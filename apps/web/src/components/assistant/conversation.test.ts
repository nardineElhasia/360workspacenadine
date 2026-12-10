/**
 * 360 Assistant conversation engine: multi-turn state, corrections, alternatives, and the
 * next question derived from real availability. Pure functions; fixtures use dates far
 * in the future so the real clock never interferes.
 */
import { describe, expect, it } from "vitest";

import type { Availability, SpaceType } from "@/app/(app)/bookings/new-booking";

import {
	applyTurn,
	type BookingState,
	bookingRequest,
	creditMinutes,
	nextDays,
	nextStep,
	planTurn,
	type TurnDraft,
	toKnown,
} from "./conversation";

const TODAY = "2030-01-10";
const DAY = "2030-01-15";
const at = (time: string, day = DAY) => `${day}T${time}:00+02:00`;
const iso = (time: string, day = DAY) => new Date(at(time, day)).toISOString();

const type = (overrides: Partial<SpaceType>): SpaceType =>
	({
		bookingMode: "slot",
		cancellationDeadlineMinutes: 60,
		code: "meeting_room",
		consumesCredit: "meeting_minutes",
		id: "type-room",
		isActive: true,
		maxAdvanceDays: 30,
		maxMinutes: 240,
		minMinutes: 30,
		nameAr: "غرفة اجتماعات",
		nameEn: "Meeting room",
		slotMinutes: 30,
		...overrides,
	}) as SpaceType;

const ROOM = type({});
const SEAT = type({
	bookingMode: "daily",
	code: "shared_seat",
	consumesCredit: null,
	id: "type-seat",
	maxAdvanceDays: 14,
	maxMinutes: null,
	minMinutes: null,
	nameAr: "مقعد مشترك",
	nameEn: "Shared seat",
	slotMinutes: null,
});
const DESK = type({
	bookingMode: "daily",
	code: "dedicated_desk",
	consumesCredit: null,
	id: "type-desk",
	nameAr: "مكتب مخصص",
	nameEn: "Dedicated desk",
});
const TYPES = [ROOM, SEAT, DESK];

/** Half-hour slots 08:00–12:00; `full` lists start times with no free place. */
function roomDay(full: string[] = [], day = DAY): Availability {
	const times = [
		"08:00",
		"08:30",
		"09:00",
		"09:30",
		"10:00",
		"10:30",
		"11:00",
		"11:30",
	];
	const slots = times.map((time, index) => ({
		endsAt: iso(times[index + 1] ?? "12:00", day),
		free: full.includes(time) ? 0 : 1,
		startsAt: iso(time, day),
	}));
	return {
		closesAt: iso("12:00", day),
		date: day,
		opensAt: iso("08:00", day),
		spaces: [
			{
				capacity: 6,
				code: "ROOM-A",
				id: "space-a",
				nameAr: "أ",
				nameEn: "Room A",
				slots,
			},
		],
		timeZone: "Africa/Tripoli",
	} as unknown as Availability;
}

const draft = (overrides: Partial<TurnDraft>): TurnDraft => ({
	date: null,
	endsAt: null,
	missingFields: [],
	spaceHint: null,
	startsAt: null,
	...overrides,
});

describe("applyTurn: multi-turn state", () => {
	it("maps a complete draft to the matching type and local times", () => {
		const state = applyTurn(
			{},
			draft({
				date: DAY,
				endsAt: at("12:00"),
				spaceHint: "Meeting room",
				startsAt: at("10:00"),
			}),
			TYPES
		);
		expect(state).toMatchObject({
			date: DAY,
			endTime: "12:00",
			startTime: "10:00",
			typeId: ROOM.id,
		});
	});

	it("keeps the picked space only while the booking is unchanged", () => {
		const known: BookingState = {
			date: DAY,
			endTime: "12:00",
			spaceId: "space-a",
			startTime: "10:00",
			typeId: ROOM.id,
		};
		const same = draft({
			date: DAY,
			endsAt: at("12:00"),
			spaceHint: "Meeting room",
			startsAt: at("10:00"),
		});
		expect(applyTurn(known, same, TYPES).spaceId).toBe("space-a");
		const corrected = draft({
			date: DAY,
			endsAt: at("13:00"),
			spaceHint: "Meeting room",
			startsAt: at("11:00"),
		});
		const next = applyTurn(known, corrected, TYPES);
		expect(next).toMatchObject({ endTime: "13:00", startTime: "11:00" });
		expect(next.spaceId).toBeUndefined();
	});

	it("drops times when the space becomes one booked per day", () => {
		const next = applyTurn(
			{ date: DAY, endTime: "12:00", startTime: "10:00", typeId: ROOM.id },
			draft({
				date: DAY,
				endsAt: at("12:00"),
				spaceHint: "Shared seat",
				startsAt: at("10:00"),
			}),
			TYPES
		);
		expect(next).toMatchObject({
			endTime: undefined,
			startTime: undefined,
			typeId: SEAT.id,
		});
	});

	it("keeps an ambiguous hint as candidates and an unknown one as a note", () => {
		expect(
			applyTurn({}, draft({ spaceHint: "desk seat" }), TYPES).candidates
		).toHaveLength(2);
		const unknown = applyTurn({}, draft({ spaceHint: "Swimming pool" }), TYPES);
		expect(unknown).toMatchObject({
			typeId: undefined,
			unknownHint: "Swimming pool",
		});
	});

	it("sends the known booking back with the +02:00 offset", () => {
		expect(
			toKnown(
				{ date: DAY, endTime: "12:00", startTime: "10:00", typeId: ROOM.id },
				TYPES
			)
		).toEqual({
			date: DAY,
			endsAt: at("12:00"),
			spaceHint: "Meeting room",
			startsAt: at("10:00"),
		});
		expect(toKnown({}, TYPES)).toEqual({
			date: null,
			endsAt: null,
			spaceHint: null,
			startsAt: null,
		});
	});
});

describe("planTurn: intents never book", () => {
	const known: BookingState = {
		date: DAY,
		endTime: "12:00",
		spaceId: "space-a",
		startTime: "10:00",
		typeId: ROOM.id,
	};
	const same = draft({
		date: DAY,
		endsAt: at("12:00"),
		spaceHint: "Meeting room",
		startsAt: at("10:00"),
	});

	it("cancel clears the booking; help leaves it alone", () => {
		expect(planTurn(known, { draft: same, intent: "cancel" }, TYPES)).toEqual({
			kind: "cancel",
			state: {},
		});
		expect(
			planTurn(known, { draft: same, intent: "unrelated" }, TYPES)
		).toEqual({ kind: "help" });
	});

	it("a question answers without touching the booking in progress", () => {
		expect(
			planTurn(known, { draft: draft({}), intent: "question" }, TYPES)
		).toEqual({ kind: "answer" });
	});

	it("confirm keeps the state for the member to press Confirm", () => {
		expect(planTurn(known, { draft: same, intent: "confirm" }, TYPES)).toEqual({
			kind: "confirm",
			state: known,
		});
	});

	it("alternatives keep the type and day and release the times", () => {
		expect(
			planTurn(known, { draft: same, intent: "alternatives" }, TYPES)
		).toEqual({
			kind: "alternatives",
			state: { date: DAY, typeId: ROOM.id },
		});
	});
});

describe("nextStep: questions from real availability", () => {
	const step = (state: BookingState, availability?: Availability) =>
		nextStep({ availability, state, today: TODAY, types: TYPES });

	it("asks for the space type first, then the day", () => {
		expect(step({}).kind).toBe("type");
		expect(step({ candidates: [SEAT.id, DESK.id] })).toMatchObject({
			ambiguous: true,
			kind: "type",
		});
		expect(step({ typeId: ROOM.id })).toMatchObject({
			kind: "date",
			problem: null,
		});
	});

	it("refuses a past day or one beyond the booking window", () => {
		expect(step({ date: "2030-01-01", typeId: ROOM.id })).toMatchObject({
			kind: "date",
			problem: "past",
		});
		expect(step({ date: "2030-03-01", typeId: ROOM.id })).toMatchObject({
			kind: "date",
			problem: "tooFar",
		});
	});

	it("waits for the chosen day's availability", () => {
		expect(step({ date: DAY, typeId: ROOM.id }).kind).toBe("loading");
		expect(
			step({ date: DAY, typeId: ROOM.id }, roomDay([], "2030-01-16")).kind
		).toBe("loading");
	});

	it("flags a requested start time that is not free and offers the free ones", () => {
		const result = step(
			{ date: DAY, endTime: "11:00", startTime: "10:00", typeId: ROOM.id },
			roomDay(["10:00"])
		);
		expect(result.kind).toBe("start");
		if (result.kind === "start") {
			expect(result.unavailable).toBe("10:00");
			expect(result.options.map((o) => o.time)).not.toContain("10:00");
		}
	});

	it("offers only ends that respect the free slots and length rules", () => {
		const result = step(
			{ date: DAY, startTime: "08:00", typeId: ROOM.id },
			roomDay(["09:30"])
		);
		expect(result.kind).toBe("end");
		if (result.kind === "end") {
			expect(result.options.map((o) => o.time)).toEqual([
				"08:30",
				"09:00",
				"09:30",
			]);
		}
	});

	it("reports a full day", () => {
		const all = [
			"08:00",
			"08:30",
			"09:00",
			"09:30",
			"10:00",
			"10:30",
			"11:00",
			"11:30",
		];
		expect(step({ date: DAY, typeId: ROOM.id }, roomDay(all)).kind).toBe(
			"dayFull"
		);
	});

	it("asks for a space, then shows the summary with the request body", () => {
		const state: BookingState = {
			date: DAY,
			endTime: "12:00",
			startTime: "10:00",
			typeId: ROOM.id,
		};
		const spaces = step(state, roomDay());
		expect(spaces).toMatchObject({ kind: "space" });
		const summary = step({ ...state, spaceId: "space-a" }, roomDay());
		expect(summary.kind).toBe("summary");
		if (summary.kind === "summary") {
			expect(creditMinutes(summary.range)).toBe(120);
			expect(bookingRequest(summary)).toEqual({
				endsAt: iso("12:00"),
				spaceId: "space-a",
				startsAt: iso("10:00"),
			});
		}
	});

	it("books a daily space by date only", () => {
		const day = {
			...roomDay(),
			spaces: roomDay().spaces.map((s) => ({
				...s,
				slots: s.slots.slice(0, 1),
			})),
		};
		const summary = step(
			{ date: DAY, spaceId: "space-a", typeId: SEAT.id },
			day as Availability
		);
		expect(summary.kind).toBe("summary");
		if (summary.kind === "summary") {
			expect(bookingRequest(summary)).toEqual({
				date: DAY,
				spaceId: "space-a",
			});
		}
	});
});

describe("nextDays", () => {
	it("lists the following days and stops at the window", () => {
		expect(nextDays("2030-01-30", "2030-02-02", 5)).toEqual([
			"2030-01-31",
			"2030-02-01",
			"2030-02-02",
		]);
	});
});
