/**
 * Day 11 live demo: natural-language sentence → BookingDraft via the Claude Agent SDK.
 *
 * ISOLATED: never imported by `src/`, never bundled (tsdown builds `src/index.ts`), never
 * touches the database or the booking API. It only produces a *draft* for a person to
 * check; a real booking still goes through `POST /api/v1/bookings` with all its rules.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	AbortError,
	type Options,
	type SDKMessage,
	type query as sdkQuery,
} from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * JSON Schema for the SDK, without the `$schema` URI: the Claude Code CLI's validator
 * rejects the draft 2020-12 meta-schema reference that `z.toJSONSchema` adds.
 */
function toSdkSchema(schema: z.ZodType): Record<string, unknown> {
	const { $schema: _meta, ...body } = z.toJSONSchema(schema) as Record<
		string,
		unknown
	>;
	return body;
}

/** The fields of the booking contract (`modules/bookings/routes.ts`) a sentence can fill. */
export const BOOKING_FIELDS = ["space", "date", "startsAt", "endsAt"] as const;

/**
 * Draft of a booking request. Mirrors the API contract (`spaceId`, `date` for daily
 * spaces, or `startsAt`/`endsAt` as ISO 8601 with offset) but holds a space *hint*:
 * a sentence names a space, it never contains its UUID. Unknown values are null and
 * listed in `missingFields`; nothing is guessed.
 */
export const BookingDraft = z
	.object({
		date: z
			.string()
			.regex(DATE, "date must be YYYY-MM-DD")
			.nullable()
			.describe("Booking day (Africa/Tripoli), YYYY-MM-DD"),
		endsAt: z.iso
			.datetime({ offset: true })
			.nullable()
			.describe("End, ISO 8601 with +02:00 offset"),
		missingFields: z
			.array(z.enum(BOOKING_FIELDS))
			.describe("Contract fields the sentence does not give"),
		spaceHint: z
			.string()
			.min(1)
			.max(120)
			.nullable()
			.describe("Space or space type as named, e.g. 'meeting room'"),
		startsAt: z.iso
			.datetime({ offset: true })
			.nullable()
			.describe("Start, ISO 8601 with +02:00 offset"),
	})
	.strict()
	.superRefine((draft, ctx) => {
		const filled = {
			date: draft.date,
			endsAt: draft.endsAt,
			space: draft.spaceHint,
			startsAt: draft.startsAt,
		};
		for (const field of BOOKING_FIELDS) {
			const isNull = filled[field] === null;
			if (isNull !== draft.missingFields.includes(field)) {
				ctx.addIssue({
					code: "custom",
					message: `${field} must be listed in missingFields exactly when it is null`,
					path: ["missingFields"],
				});
			}
		}
		if (
			draft.startsAt &&
			draft.endsAt &&
			Date.parse(draft.endsAt) <= Date.parse(draft.startsAt)
		) {
			ctx.addIssue({
				code: "custom",
				message: "endsAt must be after startsAt",
				path: ["endsAt"],
			});
		}
	});

export type BookingDraft = z.infer<typeof BookingDraft>;

/** JSON Schema handed to the SDK's structured output. */
export const bookingDraftJsonSchema = () => toSdkSchema(BookingDraft);

/**
 * Deliberately loose schema for the failure demo: every field is free text, so the
 * model can answer in words ("tomorrow afternoon") and the Zod guard must catch it.
 */
export const looseJsonSchema = () =>
	toSdkSchema(
		z.object({
			date: z.string().describe("The day, in words"),
			endsAt: z.string().describe("The end time, in words"),
			missingFields: z.array(z.string()),
			spaceHint: z.string(),
			startsAt: z.string().describe("The start time, in words"),
		})
	);

const SECRET_PATTERNS = [
	/sk-ant-[A-Za-z0-9_-]+/g,
	/(CLAUDE_CODE_OAUTH_TOKEN|ANTHROPIC_API_KEY|ANTHROPIC_AUTH_TOKEN)=\S+/g,
	/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi,
];

/** Masks credentials in any text before it is shown or logged. */
export function redact(text: string): string {
	return SECRET_PATTERNS.reduce(
		(result, pattern) =>
			result.replace(pattern, (match, prefix?: string) => {
				if (match.startsWith("sk-ant-")) {
					return "sk-ant-[REDACTED]";
				}
				const [name] = match.split("=");
				if (match.includes("=") && name) {
					return `${name}=[REDACTED]`;
				}
				return `${typeof prefix === "string" ? prefix : ""}[REDACTED]`;
			}),
		text
	);
}

export class DemoError extends Error {
	readonly kind:
		| "missing_credentials"
		| "timeout"
		| "sdk_error"
		| "no_structured_output"
		| "validation";
	readonly issues?: z.core.$ZodIssue[];

	constructor(
		message: string,
		options: {
			cause?: unknown;
			issues?: z.core.$ZodIssue[];
			kind: DemoError["kind"];
		}
	) {
		// Error text can come from the SDK/CLI; it is masked before anyone sees it.
		super(redact(message), { cause: options.cause });
		this.kind = options.kind;
		this.issues = options.issues;
	}
}

export interface ExtractOptions {
	/** Environment to read credentials from (default `process.env`). */
	env?: NodeJS.ProcessEnv;
	/** Injected for tests; defaults to the SDK's `query`. */
	queryFn?: typeof sdkQuery;
	/** Schema sent to the model (default: BookingDraft). */
	schema?: Record<string, unknown>;
	timeoutMs: number;
	/** Today's date in Africa/Tripoli, so "tomorrow" resolves. */
	today: string;
}

/** Guard 1: a credential must be configured before the SDK is started. */
export function requireCredentials(env: NodeJS.ProcessEnv) {
	const token = env.CLAUDE_CODE_OAUTH_TOKEN?.trim();
	if (!token) {
		throw new DemoError(
			"CLAUDE_CODE_OAUTH_TOKEN is not set. Run `claude setup-token` and put the token in apps/server/.env.day11 (git-ignored).",
			{ kind: "missing_credentials" }
		);
	}
	return token;
}

const SYSTEM_PROMPT = `You turn one sentence into a coworking booking draft for 360 Space (Benghazi, timezone Africa/Tripoli, UTC+02:00).
Rules: fill only what the sentence states or clearly implies; use null for anything else and list it in missingFields (space, date, startsAt, endsAt).
Resolve relative days against today's date given by the user. Times use the +02:00 offset. Do not invent a space, a date or a time.
The sentence may be in Arabic or English; always write spaceHint in English (for example "meeting room", "shared seat", "dedicated desk").`;

/** Builds SDK options with every agent capability that the extraction does not need turned off. */
export function lockedDownOptions(
	token: string,
	abortController: AbortController,
	schema: Record<string, unknown>
): Options {
	return {
		abortController,
		// Empty, throwaway working directory: nothing of the repository is visible.
		cwd: mkdtempSync(join(tmpdir(), "day11-draft-")),
		// Replaces the inherited environment: only what the CLI needs, plus the token.
		env: {
			CLAUDE_AGENT_SDK_CLIENT_APP: "360workspace-day11-demo/1.0",
			CLAUDE_CODE_OAUTH_TOKEN: token,
			HOME: process.env.HOME,
			PATH: process.env.PATH,
		},
		maxTurns: 3,
		mcpServers: {},
		model: "claude-opus-5-5",
		outputFormat: { schema, type: "json_schema" },
		persistSession: false,
		settingSources: [],
		strictMcpConfig: true,
		systemPrompt: SYSTEM_PROMPT,
		// No built-in tools at all: no Bash, Read, Write, Edit, web or subagents.
		tools: [],
	};
}

/** Extracts a BookingDraft from one sentence, with credential, SDK, schema and timeout guards. */
export async function extractBookingDraft(
	sentence: string,
	options: ExtractOptions
): Promise<{ draft: BookingDraft; raw: unknown; costUsd: number }> {
	const token = requireCredentials(options.env ?? process.env);
	const queryFn =
		options.queryFn ?? (await import("@anthropic-ai/claude-agent-sdk")).query;
	const abortController = new AbortController();
	const timer = setTimeout(() => abortController.abort(), options.timeoutMs);
	let raw: unknown;
	let costUsd = 0;
	try {
		const run = queryFn({
			options: lockedDownOptions(
				token,
				abortController,
				options.schema ?? bookingDraftJsonSchema()
			),
			prompt: `Today is ${options.today}. Sentence: ${sentence}`,
		});
		for await (const message of run as AsyncIterable<SDKMessage>) {
			if (message.type !== "result") {
				continue;
			}
			costUsd = message.total_cost_usd;
			if (message.subtype !== "success") {
				throw new DemoError(`Agent run ended with ${message.subtype}`, {
					kind: "sdk_error",
				});
			}
			raw = message.structured_output;
		}
	} catch (error) {
		if (abortController.signal.aborted || error instanceof AbortError) {
			throw new DemoError(`Cancelled after ${options.timeoutMs} ms (timeout)`, {
				cause: error,
				kind: "timeout",
			});
		}
		if (error instanceof DemoError) {
			throw error;
		}
		throw new DemoError(
			`Claude Agent SDK error: ${error instanceof Error ? error.message : String(error)}`,
			{ cause: error, kind: "sdk_error" }
		);
	} finally {
		clearTimeout(timer);
	}
	if (raw === undefined) {
		throw new DemoError("The agent returned no structured output", {
			kind: "no_structured_output",
		});
	}
	return { costUsd, draft: validateDraft(raw), raw };
}

/** Guard 3: the model's output is data until Zod accepts it. */
export function validateDraft(raw: unknown): BookingDraft {
	const parsed = BookingDraft.safeParse(raw);
	if (!parsed.success) {
		throw new DemoError(
			`Structured output failed BookingDraft validation:\n${z.prettifyError(parsed.error)}`,
			{ issues: parsed.error.issues, kind: "validation" }
		);
	}
	return parsed.data;
}
