/**
 * Day 11 evaluation runner: sends the 10 cases in docs/day-11/eval/cases.json to the real
 * `extractBookingDraft()` (Claude Agent SDK, same locked-down options and guards as the
 * product), scores them with ./score.ts and writes sanitised results next to the decision
 * note. No booking is created and no database is touched. The token is loaded
 * programmatically and never printed; every stored message goes through `redact()`.
 *
 *   npm run eval:day11 -w server -- <label>      (e.g. baseline, after)
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import {
	bookingDraftJsonSchema,
	DemoError,
	extractBookingDraft,
	redact,
	type SpaceKind,
	systemPrompt,
} from "../booking-draft";
import { credentialEnv } from "../credentials";
import {
	type CaseError,
	type CatalogType,
	type Expected,
	missingCorrect,
	type Outcome,
	scoreCase,
} from "./score";

const EVAL_DIR = new URL("../../../../../docs/day-11/eval/", import.meta.url);
const MODEL = "claude-opus-5-5";
const SDK_VERSION = "0.3.337";
const TIMEOUT_MS = 60_000;
const LABEL = /^[a-z0-9-]+$/;

interface Case {
	categories: string[];
	expected: Expected;
	id: string;
	input: string;
	language: string;
}

interface Dataset {
	cases: Case[];
	catalog: (CatalogType & { bookingMode: SpaceKind["bookingMode"] })[];
	today: string;
}

const label = process.argv[2] ?? "";
if (!LABEL.test(label)) {
	console.error("Usage: npm run eval:day11 -w server -- <label>");
	process.exit(1);
}

const sha256 = (text: string) =>
	createHash("sha256").update(text).digest("hex").slice(0, 16);
const dataset = JSON.parse(
	readFileSync(fileURLToPath(new URL("cases.json", EVAL_DIR)), "utf8")
) as Dataset;
const env = credentialEnv();
// "--no-catalog" sends the prompt without the space catalog (the schema rule stays current).
const useCatalog = !process.argv.includes("--no-catalog");
const spaceKinds: SpaceKind[] = useCatalog
	? dataset.catalog.map((type) => ({
			bookingMode: type.bookingMode,
			name: type.nameEn,
		}))
	: [];
const prompt = systemPrompt(spaceKinds);

async function runCase(item: Case) {
	const started = Date.now();
	let outcome: Outcome;
	let costUsd: number | null = null;
	try {
		const result = await extractBookingDraft(item.input, {
			env,
			spaceKinds,
			timeoutMs: TIMEOUT_MS,
			today: dataset.today,
		});
		({ costUsd } = result);
		outcome = { draft: result.draft, kind: "draft" };
	} catch (error) {
		if (error instanceof DemoError && error.kind === "validation") {
			outcome = {
				issues: (error.issues ?? []).map(
					(issue) =>
						`${issue.path.join(".") || "(root)"}: ${redact(issue.message)}`
				),
				kind: "schema",
				message: redact(error.message),
			};
		} else if (
			error instanceof DemoError &&
			error.kind === "no_structured_output"
		) {
			outcome = {
				issues: ["no structured output"],
				kind: "schema",
				message: redact(error.message),
			};
		} else {
			const message = error instanceof Error ? error.message : String(error);
			outcome = { kind: "infrastructure", message: redact(message) };
		}
	}
	const errors: CaseError[] = scoreCase(
		item.expected,
		outcome,
		dataset.catalog
	);
	return {
		actual: outcome,
		categories: item.categories,
		costUsd,
		durationMs: Date.now() - started,
		errors,
		expected: item.expected,
		id: item.id,
		input: item.input,
		language: item.language,
		missingCorrectlyIdentified: missingCorrect(item.expected, errors),
		status: errors.length === 0 ? "pass" : "fail",
	};
}

const results: Awaited<ReturnType<typeof runCase>>[] = [];
for (const item of dataset.cases) {
	// Sequential on purpose: one live call at a time, like the product.
	// biome-ignore lint/performance/noAwaitInLoops: deliberate sequential live calls
	const result = await runCase(item);
	results.push(result);
	console.log(
		`${result.status === "pass" ? "PASS" : "FAIL"} ${item.id} (${result.durationMs} ms)${result.errors.map((e) => `\n     - ${e.class} ${e.field}: expected ${JSON.stringify(e.expected)}, got ${JSON.stringify(e.actual)}`).join("")}`
	);
}

const count = (cls: CaseError["class"]) =>
	results.reduce(
		(total, result) =>
			total + result.errors.filter((e) => e.class === cls).length,
		0
	);
const passed = results.filter((result) => result.status === "pass").length;
const summary = {
	accuracy: passed / results.length,
	errors: {
		infrastructure: count("infrastructure"),
		missingInformation: count("missing_information"),
		schema: count("schema"),
		semantic: count("semantic"),
		total: results.reduce((total, result) => total + result.errors.length, 0),
	},
	failed: results.length - passed,
	missingCorrectlyIdentified: `${results.filter((r) => r.missingCorrectlyIdentified).length}/${dataset.cases.filter((c) => c.expected.missingRequired.length > 0).length}`,
	passed,
	totalCostUsd: Number(
		results
			.reduce((total, result) => total + (result.costUsd ?? 0), 0)
			.toFixed(4)
	),
};
const report = {
	label,
	meta: {
		model: MODEL,
		promptSha256: sha256(prompt),
		ranAt: new Date().toISOString(),
		schemaSha256: sha256(JSON.stringify(bookingDraftJsonSchema())),
		sdk: `@anthropic-ai/claude-agent-sdk@${SDK_VERSION}`,
		spaceCatalogInPrompt: useCatalog,
		timeZone: "Africa/Tripoli",
		today: dataset.today,
	},
	results,
	summary,
	systemPrompt: prompt,
};
const out = new URL(`results-${label}.json`, EVAL_DIR);
writeFileSync(
	fileURLToPath(out),
	`${redact(JSON.stringify(report, null, "\t"))}\n`
);
console.log(
	`\n${JSON.stringify(summary)}\nSaved docs/day-11/eval/results-${label}.json`
);
