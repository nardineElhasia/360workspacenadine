/**
 * 360 Assistant conversation engine (pure, development only).
 *
 * The booking state holds only what the member said or picked. The next question is
 * derived from that state and the *real* availability of the chosen day (existing
 * `/spaces/availability` service); nothing here invents a space, a time, a price or a
 * balance. The AI turn only updates the state; booking needs an explicit confirmation.
 */
import { lengthOptions } from "@/app/(app)/bookings/booking-rules";
import type { Availability, SpaceType } from "@/app/(app)/bookings/new-booking";

import {
	checkDate,
	type DateProblem,
	dayOf,
	evaluate,
	matchSpaceTypes,
	type TimeOption,
	timeOf,
} from "./booking-logic";

/** Tripoli has no daylight saving time: local times always carry +02:00. */
const OFFSET = "+02:00";

export type AvailableSpace = Availability["spaces"][number];

export interface BookingState {
	/** Space types the member's words could mean (more than one = ambiguous). */
	candidates?: string[];
	date?: string;
	endTime?: string;
	spaceId?: string;
	startTime?: string;
	typeId?: string;
	/** The member named a space type the workspace does not offer. */
	unknownHint?: string;
}

/** What the server returns for one turn (validated there by Zod). */
export interface TurnDraft {
	date: string | null;
	endsAt: string | null;
	missingFields: string[];
	spaceHint: string | null;
	startsAt: string | null;
}

export type Intent =
	| "alternatives"
	| "book"
	| "cancel"
	| "change"
	| "confirm"
	| "help"
	| "question"
	| "unrelated";

export interface KnownBooking {
	date: string | null;
	endsAt: string | null;
	spaceHint: string | null;
	startsAt: string | null;
}

export type Step =
	| { kind: "type"; options: SpaceType[]; ambiguous: boolean }
	| { kind: "date"; last: string; problem: DateProblem | null }
	| { kind: "loading" }
	| { kind: "dayFull"; date: string }
	| { kind: "start"; options: TimeOption[]; unavailable?: string }
	| { kind: "end"; options: TimeOption[]; unavailable?: string }
	| { kind: "space"; options: AvailableSpace[] }
	| {
			kind: "summary";
			range: { endsAt: string; startsAt: string };
			space: AvailableSpace;
			type: SpaceType;
	  };

const sameBooking = (a: BookingState, b: BookingState) =>
	a.typeId === b.typeId &&
	a.date === b.date &&
	a.startTime === b.startTime &&
	a.endTime === b.endTime;

/** Applies a validated AI turn: the server returns the whole updated draft. */
export function applyTurn(
	state: BookingState,
	draft: TurnDraft,
	types: SpaceType[]
): BookingState {
	const matches = matchSpaceTypes(draft.spaceHint, types);
	const [only] = matches;
	const next: BookingState = {
		candidates:
			matches.length > 1 ? matches.map((match) => match.id) : undefined,
		date: draft.date ?? (draft.startsAt ? dayOf(draft.startsAt) : undefined),
		endTime: draft.endsAt ? timeOf(draft.endsAt) : undefined,
		startTime: draft.startsAt ? timeOf(draft.startsAt) : undefined,
		typeId: matches.length === 1 ? only?.id : undefined,
		unknownHint:
			draft.spaceHint && matches.length === 0 ? draft.spaceHint : undefined,
	};
	const type = types.find((item) => item.id === next.typeId);
	if (type?.bookingMode === "daily") {
		next.startTime = undefined;
		next.endTime = undefined;
	}
	// A space already picked stays only while the booking it was picked for is unchanged.
	if (state.spaceId && sameBooking(state, next)) {
		next.spaceId = state.spaceId;
	}
	return next;
}

/** "Other options": keep the space type and day, release the times and the space. */
export function forAlternatives(state: BookingState): BookingState {
	return { date: state.date, typeId: state.typeId };
}

export type TurnOutcome =
	| { kind: "alternatives"; state: BookingState }
	| { kind: "answer" }
	| { kind: "cancel"; state: BookingState }
	| { kind: "confirm"; state: BookingState }
	| { kind: "help" }
	| { kind: "update"; state: BookingState };

/** What one validated AI turn does to the conversation. It never books. */
export function planTurn(
	state: BookingState,
	turn: { draft: TurnDraft; intent: Intent },
	types: SpaceType[]
): TurnOutcome {
	if (turn.intent === "cancel") {
		return { kind: "cancel", state: {} };
	}
	if (turn.intent === "help" || turn.intent === "unrelated") {
		return { kind: "help" };
	}
	// An informational question leaves the booking exactly as it was.
	if (turn.intent === "question") {
		return { kind: "answer" };
	}
	const next = applyTurn(state, turn.draft, types);
	if (turn.intent === "alternatives" && next.typeId && next.date) {
		return { kind: "alternatives", state: forAlternatives(next) };
	}
	return {
		kind: turn.intent === "confirm" ? "confirm" : "update",
		state: next,
	};
}

/** The booking as the server's turn contract expects it (null = unknown). */
export function toKnown(state: BookingState, types: SpaceType[]): KnownBooking {
	const type = types.find((item) => item.id === state.typeId);
	const at = (time?: string) =>
		state.date && time ? `${state.date}T${time}:00${OFFSET}` : null;
	return {
		date: state.date ?? null,
		endsAt: at(state.endTime),
		spaceHint: type?.nameEn ?? null,
		startsAt: at(state.startTime),
	};
}

/** Spaces of the type that can take the whole booking (free in every slot, not started). */
export function freeSpaces(
	data: Availability,
	type: SpaceType,
	range: { endsAt: string; startsAt: string } | null,
	now = Date.now()
): AvailableSpace[] {
	if (type.bookingMode === "daily") {
		return data.spaces.filter((space) => {
			const [first] = space.slots;
			return Boolean(
				first && first.free > 0 && Date.parse(first.startsAt) > now
			);
		});
	}
	if (!range) {
		return [];
	}
	const start = Date.parse(range.startsAt);
	const minutes = (Date.parse(range.endsAt) - start) / 60_000;
	return data.spaces.filter((space) => {
		const index = space.slots.findIndex(
			(slot) => Date.parse(slot.startsAt) === start
		);
		return (
			index >= 0 &&
			start > now &&
			lengthOptions(type, space.slots, index).includes(minutes)
		);
	});
}

/** The next thing to ask, from the state and the real availability of the chosen day. */
export function nextStep(input: {
	availability: Availability | undefined;
	state: BookingState;
	today: string;
	types: SpaceType[];
}): Step {
	const { availability, state, today, types } = input;
	const type = types.find((item) => item.id === state.typeId);
	if (!type) {
		const candidates = types.filter((item) =>
			state.candidates?.includes(item.id)
		);
		return candidates.length > 1
			? { ambiguous: true, kind: "type", options: candidates }
			: { ambiguous: false, kind: "type", options: types };
	}
	const { last, problem } = checkDate(state.date, today, type);
	if (!state.date || problem) {
		return { kind: "date", last, problem };
	}
	if (!availability || availability.date !== state.date) {
		return { kind: "loading" };
	}
	const result = evaluate(state, type, true, availability);
	if (result.dayFull) {
		return { date: state.date, kind: "dayFull" };
	}
	if (result.slotType && !result.startValid) {
		return {
			kind: "start",
			options: result.starts,
			unavailable: state.startTime,
		};
	}
	if (result.slotType && !result.endValid) {
		return {
			kind: "end",
			options: result.ends,
			unavailable: state.endTime,
		};
	}
	const range = result.slotType
		? result.range
		: { endsAt: availability.closesAt, startsAt: availability.opensAt };
	if (!range) {
		return { kind: "start", options: result.starts };
	}
	const options = freeSpaces(availability, type, result.range);
	const space = options.find((item) => item.id === state.spaceId);
	if (!space) {
		return { kind: "space", options };
	}
	return { kind: "summary", range, space, type };
}

/** Minutes of credit the booking uses, as the server charges it (period length). */
export function creditMinutes(range: { endsAt: string; startsAt: string }) {
	return (Date.parse(range.endsAt) - Date.parse(range.startsAt)) / 60_000;
}

/** The request body for the existing `POST /bookings` (the server validates again). */
export function bookingRequest(step: Extract<Step, { kind: "summary" }>) {
	return step.type.bookingMode === "daily"
		? { date: dayOf(step.range.startsAt), spaceId: step.space.id }
		: {
				endsAt: step.range.endsAt,
				spaceId: step.space.id,
				startsAt: step.range.startsAt,
			};
}

/** The next days (after `from`, within the window) to look at when a day is full. */
export function nextDays(from: string, last: string, count: number): string[] {
	const days: string[] = [];
	const cursor = new Date(`${from}T12:00:00Z`);
	while (days.length < count) {
		cursor.setUTCDate(cursor.getUTCDate() + 1);
		const day = cursor.toISOString().slice(0, 10);
		if (day > last) {
			break;
		}
		days.push(day);
	}
	return days;
}
