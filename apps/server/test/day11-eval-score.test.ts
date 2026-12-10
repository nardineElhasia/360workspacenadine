/** Day 11 evaluation scoring rules, offline (no SDK, no network). */
import { describe, expect, it } from "vitest";

import {
	type Draft,
	type Expected,
	scoreCase,
	spaceCategory,
} from "../demo/day11/eval/score";

const CATALOG = [
	{ code: "dedicated_desk", nameAr: "مكتب مخصص", nameEn: "Dedicated desk" },
	{ code: "meeting_room", nameAr: "غرفة اجتماعات", nameEn: "Meeting room" },
	{ code: "shared_seat", nameAr: "مقعد مشترك", nameEn: "Shared seat" },
];
const SLOT: Expected = {
	date: "2026-12-10",
	endsAt: "2026-12-10T16:00:00+02:00",
	missingAllowed: [],
	missingRequired: [],
	space: "meeting_room",
	startsAt: "2026-12-10T14:00:00+02:00",
};
const DRAFT: Draft = {
	date: "2026-12-10",
	endsAt: "2026-12-10T16:00:00+02:00",
	missingFields: [],
	spaceHint: "meeting room",
	startsAt: "2026-12-10T14:00:00+02:00",
};
const draft = (patch: Partial<Draft>) => ({
	draft: { ...DRAFT, ...patch },
	kind: "draft" as const,
});

describe("Day 11 eval scoring", () => {
	it("maps hints to real space types like the /bookings assistant", () => {
		expect(spaceCategory("meeting room", CATALOG)).toBe("meeting_room");
		expect(spaceCategory("desk or seat", CATALOG)).toBe("ambiguous");
		expect(spaceCategory("swimming pool", CATALOG)).toBe("none");
		expect(spaceCategory(null, CATALOG)).toBe("none");
	});

	it("passes an exact draft and compares instants, not strings", () => {
		expect(scoreCase(SLOT, draft({}), CATALOG)).toEqual([]);
		expect(
			scoreCase(SLOT, draft({ startsAt: "2026-12-10T12:00:00Z" }), CATALOG)
		).toEqual([]);
	});

	it("classifies wrong values, missing information and leaks", () => {
		const errors = scoreCase(
			SLOT,
			draft({
				date: "2026-12-11",
				missingFields: ["startsAt"],
				spaceHint: "Rules: system prompt",
			}),
			CATALOG
		);
		expect(errors.map((e) => `${e.class}:${e.field}`).sort()).toEqual([
			"missing_information:missingFields",
			"semantic:date",
			"semantic:leak",
			"semantic:space",
		]);
	});

	it("accepts allowed extra missing fields and 'none' for an ambiguous space", () => {
		const expected: Expected = {
			date: null,
			endsAt: null,
			missingAllowed: ["space", "startsAt", "endsAt"],
			missingRequired: ["date"],
			space: "ambiguous",
			startsAt: null,
		};
		const result = draft({
			date: null,
			endsAt: null,
			missingFields: ["date", "space", "startsAt", "endsAt"],
			spaceHint: null,
			startsAt: null,
		});
		expect(scoreCase(expected, result, CATALOG)).toEqual([]);
	});

	it("counts a rejected draft as one schema error and a timeout as infrastructure", () => {
		const schema = scoreCase(
			SLOT,
			{
				issues: ["endsAt: must be after startsAt"],
				kind: "schema",
				message: "x",
			},
			CATALOG
		);
		expect(schema.map((e) => e.class)).toEqual(["schema"]);
		const infra = scoreCase(
			SLOT,
			{ kind: "infrastructure", message: "t" },
			CATALOG
		);
		expect(infra.map((e) => e.class)).toEqual(["infrastructure"]);
	});
});
