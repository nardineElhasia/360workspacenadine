/**
 * Day 11 demo CLI. From apps/server:
 *   npm run demo:day11 -- [--invalid] [--timeout-ms 30000] ["sentence"]
 * Reads CLAUDE_CODE_OAUTH_TOKEN from the git-ignored apps/server/.env.day11 (if present).
 * Prints the draft only; it creates no booking and writes nothing to the database.
 */
import { parseArgs } from "node:util";

import {
	DemoError,
	extractBookingDraft,
	looseJsonSchema,
	redact,
} from "./booking-draft";

const DEFAULT_SENTENCE =
	"Book me a meeting room tomorrow from 2pm to 4pm for a team workshop.";
const DEFAULT_TIMEOUT_MS = 60_000;
const EXIT = {
	missing_credentials: 3,
	no_structured_output: 1,
	sdk_error: 1,
	timeout: 4,
	validation: 2,
} as const;

const { positionals, values } = parseArgs({
	allowPositionals: true,
	options: {
		invalid: { default: false, type: "boolean" },
		"timeout-ms": { type: "string" },
	},
});

const sentence = positionals.join(" ") || DEFAULT_SENTENCE;
const timeoutMs = Number(
	values["timeout-ms"] ?? process.env.DAY11_TIMEOUT_MS ?? DEFAULT_TIMEOUT_MS
);
const today = new Intl.DateTimeFormat("en-CA", {
	timeZone: "Africa/Tripoli",
}).format(new Date());

console.log(`Sentence : ${sentence}`);
console.log(`Today    : ${today} (Africa/Tripoli)`);
console.log(`Timeout  : ${timeoutMs} ms`);
console.log(
	`Schema   : ${values.invalid ? "LOOSE (failure demo)" : "BookingDraft"}`
);

try {
	const started = Date.now();
	const { costUsd, draft } = await extractBookingDraft(sentence, {
		schema: values.invalid ? looseJsonSchema() : undefined,
		timeoutMs,
		today,
	});
	console.log(
		`\n✅ Valid BookingDraft (${Date.now() - started} ms, ~$${costUsd.toFixed(4)}):`
	);
	console.log(JSON.stringify(draft, null, 2));
	console.log("\n(Draft only: no booking was created.)");
} catch (error) {
	if (error instanceof DemoError) {
		console.error(`\n❌ ${error.kind}: ${error.message}`);
		process.exit(EXIT[error.kind]);
	}
	// Unexpected errors: print a redacted message only, never the raw error object.
	console.error(
		`\n❌ unexpected: ${redact(error instanceof Error ? error.message : String(error))}`
	);
	process.exit(1);
}
