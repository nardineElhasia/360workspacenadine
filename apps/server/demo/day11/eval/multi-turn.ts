/**
 * 360 Assistant multi-turn evaluation: sends each conversation in
 * docs/360-assistant/eval/conversations.json to the real `assistantTurn()` (Claude Agent
 * SDK, same locked-down options and guards as the product) and scores every turn.
 *
 * Each turn is scored on its own: it receives the *expected* state of the previous turn
 * (teacher forcing), so one early mistake does not hide how later turns behave. No booking
 * is created and no database is touched. The token is loaded programmatically and never
 * printed; stored messages go through `redact()`.
 *
 *   npm run eval:assistant -w server -- <label>
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import {
	type AssistantTurn,
	assistantTurn,
	type HistoryEntry,
	type KnownBooking,
} from "../assistant";
import { DemoError, redact, type SpaceKind } from "../booking-draft";
import { credentialEnv } from "../credentials";

const ROOT = new URL("../../../../../docs/", import.meta.url);
const TIMEOUT_MS = 60_000;
const LABEL = /^[a-z0-9-]+$/;
const FIELDS = ["date", "startsAt", "endsAt", "spaceHint"] as const;

interface Expected {
	draft: KnownBooking & { missingFields: string[] };
	intents: string[];
}
interface Conversation {
	categories: string[];
	id: string;
	language: string;
	start?: KnownBooking;
	turns: { expected: Expected; message: string }[];
}
interface Dataset {
	assistantLine: string;
	conversations: Conversation[];
	today: string;
}

const label = process.argv[2] ?? "";
if (!LABEL.test(label)) {
	console.error("Usage: npm run eval:assistant -w server -- <label>");
	process.exit(1);
}

const read = (path: string) =>
	JSON.parse(readFileSync(fileURLToPath(new URL(path, ROOT)), "utf8"));
const dataset = read("360-assistant/eval/conversations.json") as Dataset;
const catalog = read("day-11/eval/cases.json").catalog as {
	bookingMode: SpaceKind["bookingMode"];
	nameEn: string;
}[];
const spaceKinds: SpaceKind[] = catalog.map((type) => ({
	bookingMode: type.bookingMode,
	name: type.nameEn,
}));
const env = credentialEnv();
const EMPTY: KnownBooking = {
	date: null,
	endsAt: null,
	spaceHint: null,
	startsAt: null,
};

const same = (
	field: (typeof FIELDS)[number],
	a: string | null,
	b: string | null
) => {
	if (a === null || b === null) {
		return a === b;
	}
	if (field === "startsAt" || field === "endsAt") {
		return Date.parse(a) === Date.parse(b);
	}
	return a.toLowerCase() === b.toLowerCase();
};

/** Error classes of one turn, compared with the expected result. */
function score(expected: Expected, actual: AssistantTurn): string[] {
	const errors: string[] = [];
	for (const field of FIELDS) {
		if (!same(field, expected.draft[field], actual.draft[field])) {
			errors.push(`wrong-${field}`);
		}
	}
	const want = [...expected.draft.missingFields].sort().join(",");
	const got = [...actual.draft.missingFields].sort().join(",");
	if (want !== got) {
		errors.push("wrong-missing");
	}
	if (!expected.intents.includes(actual.intent)) {
		errors.push("wrong-intent");
	}
	return errors;
}

async function runTurn(
	conversation: Conversation,
	index: number
): Promise<Record<string, unknown>> {
	const turn = conversation.turns[index];
	if (!turn) {
		throw new Error("missing turn");
	}
	const previous = conversation.turns[index - 1]?.expected.draft;
	const current: KnownBooking = previous
		? {
				date: previous.date,
				endsAt: previous.endsAt,
				spaceHint: previous.spaceHint,
				startsAt: previous.startsAt,
			}
		: (conversation.start ?? EMPTY);
	const history: HistoryEntry[] = conversation.turns
		.slice(0, index)
		.flatMap((earlier) => [
			{ role: "member" as const, text: earlier.message },
			{ role: "assistant" as const, text: dataset.assistantLine },
		]);
	const started = Date.now();
	try {
		const result = await assistantTurn(
			{ current, history, message: turn.message },
			{ env, spaceKinds, timeoutMs: TIMEOUT_MS, today: dataset.today }
		);
		return {
			actual: result.turn,
			costUsd: result.costUsd,
			durationMs: Date.now() - started,
			errors: score(turn.expected, result.turn),
		};
	} catch (error) {
		const kind = error instanceof DemoError ? error.kind : "infrastructure";
		const message = error instanceof Error ? error.message : String(error);
		return {
			actual: null,
			durationMs: Date.now() - started,
			errors: [kind === "validation" ? "schema" : "infrastructure"],
			message: redact(message),
		};
	}
}

const results: Record<string, unknown>[] = [];
for (const conversation of dataset.conversations) {
	for (let index = 0; index < conversation.turns.length; index += 1) {
		// biome-ignore lint/performance/noAwaitInLoops: sequential on purpose (one run at a time, comparable latency).
		const result = await runTurn(conversation, index);
		const errors = result.errors as string[];
		console.log(
			`${conversation.id} turn ${index + 1}: ${errors.length === 0 ? "pass" : errors.join(", ")}`
		);
		results.push({
			categories: conversation.categories,
			conversation: conversation.id,
			language: conversation.language,
			message: conversation.turns[index]?.message,
			turn: index + 1,
			...result,
		});
	}
}

const passed = results.filter(
	(r) => (r.errors as string[]).length === 0
).length;
const counts: Record<string, number> = {};
for (const result of results) {
	for (const error of result.errors as string[]) {
		counts[error] = (counts[error] ?? 0) + 1;
	}
}
const summary = {
	accuracy: Number((passed / results.length).toFixed(3)),
	errorCounts: counts,
	label,
	passed,
	ranAt: new Date().toISOString(),
	today: dataset.today,
	turns: results.length,
};
writeFileSync(
	fileURLToPath(new URL(`360-assistant/eval/results-${label}.json`, ROOT)),
	`${JSON.stringify({ results, summary }, null, 2)}\n`
);
console.log(JSON.stringify(summary));
