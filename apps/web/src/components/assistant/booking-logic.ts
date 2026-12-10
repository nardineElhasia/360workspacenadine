/**
 * Pure booking helpers for 360 Assistant (development only).
 * Everything is derived from the AI draft and the real availability returned by the
 * existing `/spaces/availability` service. Nothing here invents a value: a field the
 * draft did not give stays empty until the member answers.
 */
import {
	bookingDateSchema,
	lastBookingDate,
	lengthOptions,
} from "@/app/(app)/bookings/booking-rules";
import type { Availability, SpaceType } from "@/app/(app)/bookings/new-booking";

const TIME_ZONE = "Africa/Tripoli";
const WORD = /[\p{L}\p{N}]+/gu;
const MIN_WORD = 3;
const MINUTE_MS = 60_000;

export type DraftField = "date" | "endsAt" | "space" | "startsAt";

export interface BookingDraft {
	date: string | null;
	endsAt: string | null;
	missingFields: DraftField[];
	spaceHint: string | null;
	startsAt: string | null;
}

/** The member's answers; times are local "HH:MM" so they survive a change of day. */
export interface Answers {
	date?: string;
	endTime?: string;
	startTime?: string;
	typeId?: string;
}

const localTime = new Intl.DateTimeFormat("en-GB", {
	hour: "2-digit",
	hourCycle: "h23",
	minute: "2-digit",
	timeZone: TIME_ZONE,
});
const localDay = new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE });

/** "HH:MM" of an ISO datetime in the workspace's timezone. */
export const timeOf = (iso: string) => localTime.format(new Date(iso));
/** "YYYY-MM-DD" of an ISO datetime in the workspace's timezone. */
export const dayOf = (iso: string) => localDay.format(new Date(iso));

const minutesOf = (time: string) => {
	const [hours = 0, minutes = 0] = time.split(":").map(Number);
	return hours * 60 + minutes;
};

const words = (text: string) =>
	(text.toLocaleLowerCase().match(WORD) ?? []).filter(
		(word) => word.length >= MIN_WORD
	);

/**
 * Space types that best match the model's free-text hint (English and Arabic names and
 * the code). More than one result means the hint is ambiguous; none means unknown.
 */
export function matchSpaceTypes(
	hint: string | null,
	types: SpaceType[]
): SpaceType[] {
	if (!hint) {
		return [];
	}
	const wanted = new Set(words(hint));
	let best = 0;
	let matches: SpaceType[] = [];
	for (const type of types) {
		const names = words(
			`${type.nameEn} ${type.nameAr} ${type.code.replaceAll("_", " ")}`
		);
		const score = names.filter((word) => wanted.has(word)).length;
		if (score > best) {
			best = score;
			matches = [type];
		} else if (score > 0 && score === best) {
			matches.push(type);
		}
	}
	return matches;
}

/** First answers from the draft: only what the member actually said. */
export function answersFromDraft(
	draft: BookingDraft,
	types: SpaceType[]
): { answers: Answers; candidates: SpaceType[] } {
	const candidates = matchSpaceTypes(draft.spaceHint, types);
	const date =
		draft.date ?? (draft.startsAt ? dayOf(draft.startsAt) : undefined);
	return {
		answers: {
			date,
			endTime: draft.endsAt ? timeOf(draft.endsAt) : undefined,
			startTime: draft.startsAt ? timeOf(draft.startsAt) : undefined,
			typeId: candidates.length === 1 ? candidates[0]?.id : undefined,
		},
		candidates,
	};
}

export type DateProblem = "invalid" | "past" | "tooFar";

/** The same date rule as the booking form (the server repeats it). */
export function checkDate(
	date: string | undefined,
	today: string,
	type: SpaceType | undefined
): { last: string; problem: DateProblem | null } {
	const last = lastBookingDate(today, type?.maxAdvanceDays ?? 14);
	if (!date) {
		return { last, problem: null };
	}
	const check = bookingDateSchema(today, last).safeParse(date);
	return {
		last,
		problem: check.success
			? null
			: (check.error.issues[0]?.message as DateProblem),
	};
}

export interface TimeOption {
	/** ISO start of the slot in at least one space. */
	iso: string;
	time: string;
}

/** Start times that at least one space can still offer (free, not past, a valid length). */
export function startOptions(
	data: Availability,
	type: SpaceType,
	now = Date.now()
): TimeOption[] {
	const seen = new Map<string, TimeOption>();
	for (const space of data.spaces) {
		space.slots.forEach((slot, index) => {
			const usable =
				slot.free > 0 &&
				Date.parse(slot.startsAt) > now &&
				lengthOptions(type, space.slots, index).length > 0;
			const time = timeOf(slot.startsAt);
			if (usable && !seen.has(time)) {
				seen.set(time, { iso: slot.startsAt, time });
			}
		});
	}
	return [...seen.values()].sort((a, b) => a.iso.localeCompare(b.iso));
}

/** End times allowed after `startTime` in at least one space (type length rules, free slots). */
export function endOptions(
	data: Availability,
	type: SpaceType,
	startTime: string
): TimeOption[] {
	const seen = new Map<string, TimeOption>();
	for (const space of data.spaces) {
		const index = space.slots.findIndex(
			(slot) => timeOf(slot.startsAt) === startTime
		);
		if (index < 0) {
			continue;
		}
		const start = Date.parse(space.slots[index]?.startsAt ?? "");
		for (const minutes of lengthOptions(type, space.slots, index)) {
			const iso = new Date(start + minutes * MINUTE_MS).toISOString();
			const time = timeOf(iso);
			if (!seen.has(time)) {
				seen.set(time, { iso, time });
			}
		}
	}
	return [...seen.values()].sort((a, b) => a.iso.localeCompare(b.iso));
}

/** Daily types: can any space still be self-booked that day? (Same rule as the form.) */
export function dailyBookable(data: Availability, now = Date.now()) {
	return data.spaces.some((space) => {
		const [first] = space.slots;
		return Boolean(first && first.free > 0 && Date.parse(first.startsAt) > now);
	});
}

/** ISO start and end for the form, from the chosen local times on the chosen day. */
export function slotRange(
	starts: TimeOption[],
	startTime: string,
	endTime: string
): { endsAt: string; startsAt: string } | null {
	const start = starts.find((option) => option.time === startTime);
	if (!start) {
		return null;
	}
	const length = minutesOf(endTime) - minutesOf(startTime);
	if (length <= 0) {
		return null;
	}
	return {
		endsAt: new Date(Date.parse(start.iso) + length * MINUTE_MS).toISOString(),
		startsAt: start.iso,
	};
}

export interface Evaluation {
	complete: boolean;
	dateDone: boolean;
	/** The day is valid but nothing of this type can be booked on it. */
	dayFull: boolean;
	ends: TimeOption[];
	endValid: boolean;
	range: { endsAt: string; startsAt: string } | null;
	slotType: boolean;
	starts: TimeOption[];
	startValid: boolean;
}

/** Which answers are complete and valid against the real availability of the chosen day. */
export function evaluate(
	answers: Answers,
	type: SpaceType | undefined,
	dateValid: boolean,
	data: Availability | undefined
): Evaluation {
	const slotType = type?.bookingMode === "slot";
	if (!(type && data && dateValid)) {
		const empty: TimeOption[] = [];
		return {
			complete: false,
			dateDone: false,
			dayFull: false,
			ends: empty,
			endValid: false,
			range: null,
			slotType,
			starts: empty,
			startValid: false,
		};
	}
	if (!slotType) {
		const dayFull = !dailyBookable(data);
		return {
			complete: !dayFull,
			dateDone: !dayFull,
			dayFull,
			ends: [],
			endValid: false,
			range: null,
			slotType,
			starts: [],
			startValid: false,
		};
	}
	const starts = startOptions(data, type);
	const { endTime, startTime } = answers;
	const startValid = starts.some((option) => option.time === startTime);
	const ends = startValid && startTime ? endOptions(data, type, startTime) : [];
	const endValid = ends.some((option) => option.time === endTime);
	const range =
		startValid && endValid && startTime && endTime
			? slotRange(starts, startTime, endTime)
			: null;
	const dayFull = starts.length === 0;
	return {
		complete: range !== null,
		dateDone: !dayFull,
		dayFull,
		ends,
		endValid,
		range,
		slotType,
		starts,
		startValid,
	};
}
