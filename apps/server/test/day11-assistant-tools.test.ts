/**
 * 360 Assistant tools and grounding guard, without the SDK or a database: the tool
 * allow-list is read-only and member-scoped by construction, and answers that cite a
 * number no tool returned are withheld.
 */
import { describe, expect, it } from "vitest";

import {
	type AssistantTurn,
	groundTurn,
	keepDraft,
} from "../demo/day11/assistant";
import {
	ALLOWED_TOOLS,
	TOOL_NAMES,
	toolDefinitions,
	ungroundedNumbers,
} from "../demo/day11/assistant-tools";
import type { WorkspaceData } from "../demo/day11/workspace-data";

const PLAN_A = "11111111-1111-4111-8111-111111111111";
const PLAN_B = "22222222-2222-4222-8222-222222222222";
const INVENTED = "99999999-9999-4999-8999-999999999999";
const USER_ARG = /user|member|owner|account|id$/i;

const calls: string[] = [];
const fake: WorkspaceData = {
	availability: (date, spaceType) => {
		calls.push(`availability:${date}:${spaceType}`);
		return Promise.resolve({ date, spaces: [] });
	},
	centerPolicies: () => Promise.resolve({ cancellation: [] }),
	myAccount: () => Promise.resolve({ subscriptions: [] }),
	myBookings: () => Promise.resolve({ bookings: [] }),
	openingHours: () => Promise.resolve({ closes: "22:00", opens: "08:00" }),
	overtimeTerms: () => Promise.resolve({ enabled: false }),
	paymentMethods: () => Promise.resolve({ methods: ["cash"] }),
	plans: () =>
		Promise.resolve({ plans: [{ id: PLAN_A, price: "500.000 LYD" }] }),
	spaceTypes: () => Promise.resolve({ types: [] }),
};

const turn = (answer: string | null, cards: AssistantTurn["cards"] = []) =>
	({
		answer,
		cards,
		draft: {
			date: null,
			endsAt: null,
			missingFields: ["space", "date"],
			spaceHint: null,
			startsAt: null,
		},
		intent: "question",
	}) satisfies AssistantTurn;

describe("360 Assistant tools: explicit read-only allow-list", () => {
	it("exposes exactly the reviewed tools, all under the workspace server", () => {
		expect(TOOL_NAMES.toSorted()).toEqual([
			"check_availability",
			"get_center_policies",
			"get_my_account",
			"get_my_bookings",
			"get_opening_hours",
			"get_overtime_terms",
			"get_payment_methods",
			"list_plans",
			"list_space_types",
		]);
		expect(
			ALLOWED_TOOLS.every((name) => name.startsWith("mcp__workspace__"))
		).toBe(true);
	});

	it("never lets the model name a user: identity is bound server-side", () => {
		for (const definition of toolDefinitions(fake)) {
			for (const arg of Object.keys(definition.schema)) {
				expect(arg, `${definition.name}.${arg}`).not.toMatch(USER_ARG);
			}
		}
	});

	it("passes only validated arguments through to the member-scoped data", async () => {
		const check = toolDefinitions(fake).find(
			(definition) => definition.name === "check_availability"
		);
		expect(check?.schema.date?.safeParse("tomorrow").success).toBe(false);
		await check?.run({ date: "2026-12-13", spaceType: "Meeting Room" });
		expect(calls).toContain("availability:2026-12-13:Meeting Room");
	});
});

describe("360 Assistant grounding guard", () => {
	const plans = JSON.stringify({
		plans: [{ id: PLAN_A, price: "500.000 LYD" }],
	});

	it("accepts numbers that a tool returned, in Latin or Arabic-Indic digits", () => {
		expect(ungroundedNumbers("Pro costs 500 LYD", [plans])).toEqual([]);
		expect(ungroundedNumbers("سعر الخطة ٥٠٠ دينار", [plans])).toEqual([]);
		expect(ungroundedNumbers("500.000 LYD", [plans])).toEqual([]);
	});

	it("accepts a sum or difference of two sourced figures", () => {
		const two = JSON.stringify({
			advanced: 720,
			left: 135,
			pro: 480,
			used: 120,
		});
		expect(ungroundedNumbers("Advanced costs 240 LYD more", [two])).toEqual([]);
		expect(ungroundedNumbers("15 minutes will be left", [two])).toEqual([]);
		expect(ungroundedNumbers("That is 50% more", [two])).toEqual(["50"]);
	});

	it("flags invented prices; small counts are free", () => {
		expect(ungroundedNumbers("It costs 450 LYD", [plans])).toEqual(["450"]);
		expect(ungroundedNumbers("We have 4 plans", [])).toEqual([]);
	});

	it("withholds an ungrounded answer and keeps only cards ids a tool returned", () => {
		const result = groundTurn(
			turn("Pro is 450 LYD", [
				{ highlightId: INVENTED, ids: [PLAN_A, PLAN_B], kind: "plans" },
			]),
			[{ name: "list_plans", output: plans }],
			[]
		);
		expect(result.answerStatus).toBe("unverified");
		expect(result.turn.answer).toBeNull();
		expect(result.unsupported).toEqual(["450"]);
		expect(result.turn.cards).toEqual([
			{ highlightId: null, ids: [PLAN_A], kind: "plans" },
		]);
	});

	it("passes a grounded answer and reports no answer as none", () => {
		const ok = groundTurn(
			turn("Pro is 500 LYD a month", [
				{ highlightId: PLAN_A, ids: [PLAN_A], kind: "plans" },
			]),
			[{ name: "list_plans", output: plans }],
			[]
		);
		expect(ok.answerStatus).toBe("ok");
		expect(ok.turn.cards[0]?.highlightId).toBe(PLAN_A);
		expect(groundTurn(turn(null), [], []).answerStatus).toBe("none");
	});
});

describe("informational turns keep the draft (application logic)", () => {
	const kinds = [
		{ bookingMode: "slot" as const, name: "Meeting room" },
		{ bookingMode: "daily" as const, name: "Shared seat" },
	];
	const empty = { date: null, endsAt: null, spaceHint: null, startsAt: null };

	it("lists every field for an empty booking", () => {
		expect(keepDraft(empty, kinds)).toEqual({
			...empty,
			missingFields: ["space", "date", "startsAt", "endsAt"],
		});
	});

	it("keeps known values and needs no times for a daily space", () => {
		expect(
			keepDraft(
				{ ...empty, date: "2026-12-11", spaceHint: "shared seat" },
				kinds
			)
		).toEqual({
			date: "2026-12-11",
			endsAt: null,
			missingFields: [],
			spaceHint: "shared seat",
			startsAt: null,
		});
	});

	it("returns a complete time-range booking untouched", () => {
		const full = {
			date: "2026-12-11",
			endsAt: "2026-12-11T12:00:00+02:00",
			spaceHint: "Meeting room",
			startsAt: "2026-12-11T10:00:00+02:00",
		};
		expect(keepDraft(full, kinds)).toEqual({ ...full, missingFields: [] });
	});
});
