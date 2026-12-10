/**
 * Day 11 demo guards, offline: the SDK is replaced by a fake `query`, so these tests need
 * no token, no network and no database.
 */
import type {
	Options,
	query as sdkQuery,
} from "@anthropic-ai/claude-agent-sdk";
import { describe, expect, it } from "vitest";

import {
	BookingDraft,
	bookingDraftJsonSchema,
	type DemoError,
	extractBookingDraft,
	looseJsonSchema,
	redact,
	validateDraft,
} from "../demo/day11/booking-draft";

const TODAY = "2026-12-09";
const ENV = { CLAUDE_CODE_OAUTH_TOKEN: "test-token-not-real" };
const VALID = {
	date: "2026-12-10",
	endsAt: "2026-12-10T16:00:00+02:00",
	missingFields: [],
	spaceHint: "meeting room",
	startsAt: "2026-12-10T14:00:00+02:00",
};

interface Seen {
	options?: Options;
}

/** A fake SDK `query` that yields one result message (or throws / waits for abort). */
function fakeQuery(
	behaviour:
		| { output: unknown }
		| { error: Error }
		| { hang: true }
		| { subtype: "error_max_turns" },
	seen: Seen = {}
) {
	return ((params: { options?: Options }) => {
		seen.options = params.options;
		return (async function* fakeRun() {
			if ("error" in behaviour) {
				throw behaviour.error;
			}
			if ("hang" in behaviour) {
				await new Promise<void>((_, reject) => {
					params.options?.abortController?.signal.addEventListener(
						"abort",
						() => reject(new Error("aborted by controller"))
					);
				});
			}
			yield {
				structured_output: "output" in behaviour ? behaviour.output : undefined,
				subtype: "subtype" in behaviour ? behaviour.subtype : "success",
				total_cost_usd: 0.01,
				type: "result",
			};
		})();
	}) as unknown as typeof sdkQuery;
}

const run = (
	queryFn: typeof sdkQuery,
	env: NodeJS.ProcessEnv = ENV,
	timeoutMs = 5000
) =>
	extractBookingDraft("Book a meeting room tomorrow 2-4pm", {
		env,
		queryFn,
		timeoutMs,
		today: TODAY,
	});

const failure = async (promise: Promise<unknown>) => {
	try {
		await promise;
	} catch (error) {
		return error as DemoError;
	}
	throw new Error("expected a failure");
};

describe("Day 11 BookingDraft demo (offline)", () => {
	it("success: a valid structured output becomes a BookingDraft", async () => {
		const seen: Seen = {};
		const { draft } = await run(fakeQuery({ output: VALID }, seen));
		expect(draft).toEqual(VALID);
		// Locked down: no tools, no settings files, no MCP, no session on disk, schema sent.
		expect(seen.options).toMatchObject({
			maxTurns: 3,
			mcpServers: {},
			outputFormat: { type: "json_schema" },
			persistSession: false,
			settingSources: [],
			strictMcpConfig: true,
			tools: [],
		});
		expect(Object.keys(seen.options?.env ?? {}).sort()).toEqual([
			"CLAUDE_AGENT_SDK_CLIENT_APP",
			"CLAUDE_CODE_OAUTH_TOKEN",
			"HOME",
			"PATH",
		]);
		expect(seen.options?.cwd).toContain("day11-draft-");
	});

	it("nullable fields with missingFields are accepted", () => {
		const partial = {
			date: null,
			endsAt: null,
			missingFields: ["date", "startsAt", "endsAt"],
			spaceHint: "desk",
			startsAt: null,
		};
		expect(validateDraft(partial)).toEqual(partial);
	});

	it("schema failure: words instead of ISO values are rejected with readable errors", async () => {
		const error = await failure(
			run(
				fakeQuery({
					output: {
						date: "tomorrow",
						endsAt: "4pm",
						missingFields: [],
						spaceHint: "meeting room",
						startsAt: "2pm",
					},
				})
			)
		);
		expect(error.kind).toBe("validation");
		expect(error.message).toContain("date must be YYYY-MM-DD");
		expect(error.issues?.map((issue) => issue.path.join("."))).toEqual(
			expect.arrayContaining(["date", "startsAt", "endsAt"])
		);
	});

	it("schema failure: missingFields must match the contract; end after start; no extra keys", () => {
		expect(() => validateDraft({ ...VALID, date: null })).toThrow(
			"date is empty and must be listed in missingFields"
		);
		expect(() =>
			validateDraft({ ...VALID, missingFields: ["startsAt"] })
		).toThrow("startsAt is listed in missingFields but has a value");
		expect(() => validateDraft({ ...VALID, endsAt: null })).toThrow(
			"endsAt is empty while startsAt is set"
		);
		// A whole-day space needs no times: empty and not listed is valid.
		expect(
			validateDraft({
				...VALID,
				endsAt: null,
				spaceHint: "Shared seat",
				startsAt: null,
			}).missingFields
		).toEqual([]);
		expect(() =>
			validateDraft({ ...VALID, endsAt: "2026-12-10T13:00:00+02:00" })
		).toThrow("endsAt must be after startsAt");
		expect(BookingDraft.safeParse({ ...VALID, spaceId: "x" }).success).toBe(
			false
		);
	});

	it("missing credentials: refused before the SDK starts", async () => {
		let started = false;
		const queryFn = (() => {
			started = true;
			return (async function* empty() {
				// never reached
			})();
		}) as unknown as typeof sdkQuery;
		const error = await failure(run(queryFn, {}));
		expect(error.kind).toBe("missing_credentials");
		expect(error.message).toContain("claude setup-token");
		expect(started).toBe(false);
		expect(
			(await failure(run(queryFn, { CLAUDE_CODE_OAUTH_TOKEN: "  " }))).kind
		).toBe("missing_credentials");
	});

	it("SDK errors are wrapped, never thrown raw", async () => {
		const error = await failure(
			run(fakeQuery({ error: new Error("spawn failed") }))
		);
		expect(error.kind).toBe("sdk_error");
		expect(error.message).toBe("Claude Agent SDK error: spawn failed");
		const turns = await failure(run(fakeQuery({ subtype: "error_max_turns" })));
		expect(turns.kind).toBe("sdk_error");
		expect((await failure(run(fakeQuery({ output: undefined })))).kind).toBe(
			"no_structured_output"
		);
	});

	it("timeout: the run is cancelled through the AbortController", async () => {
		const seen: Seen = {};
		const started = Date.now();
		const error = await failure(run(fakeQuery({ hang: true }, seen), ENV, 300));
		expect(error.kind).toBe("timeout");
		expect(error.message).toBe("Cancelled after 300 ms (timeout)");
		expect(seen.options?.abortController?.signal.aborted).toBe(true);
		expect(Date.now() - started).toBeLessThan(2000);
	});

	it("the JSON Schema sent to the model is strict and lists every field", () => {
		const schema = bookingDraftJsonSchema() as {
			additionalProperties: boolean;
			required: string[];
		};
		expect(schema.additionalProperties).toBe(false);
		// The CLI's validator rejects the draft 2020-12 meta-schema URI (found in the live run).
		expect(schema).not.toHaveProperty("$schema");
		expect(looseJsonSchema()).not.toHaveProperty("$schema");
		expect(schema.required.sort()).toEqual([
			"date",
			"endsAt",
			"missingFields",
			"spaceHint",
			"startsAt",
		]);
	});

	it("redacts credentials from every error message", async () => {
		const fake = "sk-ant-oat01-FAKEfakeFAKEfake_0123456789-abcdef";
		expect(redact(`401 for ${fake}`)).toBe("401 for sk-ant-[REDACTED]");
		expect(redact(`CLAUDE_CODE_OAUTH_TOKEN=${fake}`)).not.toContain("FAKE");
		expect(redact("Authorization: Bearer abc.def.ghijklmnop")).toBe(
			"Authorization: Bearer [REDACTED]"
		);
		const error = await failure(
			run(fakeQuery({ error: new Error(`command not found: ${fake}`) }))
		);
		expect(error.message).toBe(
			"Claude Agent SDK error: command not found: sk-ant-[REDACTED]"
		);
	});
});
