/**
 * Day 11 AI Booking Playground: development-only HTTP route around the existing demo
 * (`extractBookingDraft`). Loaded by `src/index.ts` only when NODE_ENV is not
 * "production", through a non-literal dynamic import that the production bundler cannot
 * follow. It creates no booking and never touches the database.
 *
 * POST /api/v1/dev/ai/booking-draft   { sentence, timeoutMs?, schema?: "strict" | "loose" }
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import { type Context, Hono } from "hono";
import { z } from "zod";

import type { AppEnv } from "../../src/context";
import { AppError, errorBody } from "../../src/lib/errors";
import { loadSession, requirePermission } from "../../src/middleware/auth";
import {
	DemoError,
	type ExtractOptions,
	extractBookingDraft,
	looseJsonSchema,
	redact,
} from "./booking-draft";

const ENV_FILE = fileURLToPath(new URL("../../.env.day11", import.meta.url));
const MIN_TIMEOUT_MS = 1000;
const MAX_TIMEOUT_MS = 60_000;

const body = z
	.object({
		/** "loose" sends the free-text schema so the Zod guard can be seen failing. */
		schema: z.enum(["strict", "loose"]).default("strict"),
		sentence: z.string().trim().min(3).max(500),
		timeoutMs: z
			.number()
			.int()
			.min(MIN_TIMEOUT_MS)
			.max(MAX_TIMEOUT_MS)
			.default(MAX_TIMEOUT_MS),
	})
	.strict();

/**
 * Reads the token from the git-ignored `.env.day11` into a private object on each call.
 * It is never copied into `process.env`, logged or returned.
 */
function credentialEnv(): NodeJS.ProcessEnv {
	try {
		const parsed = parseEnv(readFileSync(ENV_FILE, "utf8"));
		return { CLAUDE_CODE_OAUTH_TOKEN: parsed.CLAUDE_CODE_OAUTH_TOKEN };
	} catch {
		return {};
	}
}

const STATUS: Record<DemoError["kind"], 422 | 502 | 503 | 504> = {
	missing_credentials: 503,
	no_structured_output: 502,
	sdk_error: 502,
	timeout: 504,
	validation: 422,
};

const CODE: Record<DemoError["kind"], string> = {
	missing_credentials: "AI_NOT_CONFIGURED",
	no_structured_output: "AI_NO_OUTPUT",
	sdk_error: "AI_SDK_ERROR",
	timeout: "AI_TIMEOUT",
	validation: "AI_VALIDATION",
};

/** One run at a time per user: each call spends real tokens. */
const running = new Set<string>();

const assistantBody = z
	.object({ sentence: z.string().trim().min(3).max(500) })
	.strict();

type DraftInput = z.infer<typeof body>;

function errorResponse(c: Context<AppEnv>, error: DemoError, started: number) {
	return c.json(
		{
			error: {
				code: CODE[error.kind],
				details: {
					durationMs: Date.now() - started,
					issues: error.issues?.map((issue) => ({
						message: issue.message,
						path: issue.path.join("."),
					})),
					kind: error.kind,
				},
				message: redact(error.message),
			},
		},
		STATUS[error.kind]
	);
}

export function createDay11PlaygroundRoutes(
	options: {
		extract?: typeof extractBookingDraft;
		credentials?: () => NodeJS.ProcessEnv;
		nodeEnv?: string;
	} = {}
) {
	const extract = options.extract ?? extractBookingDraft;
	const credentials = options.credentials ?? credentialEnv;

	/** Runs the guarded extraction once for the signed-in user; never books or writes. */
	async function run(
		c: Context<AppEnv>,
		input: DraftInput,
		shape: (result: Awaited<ReturnType<typeof extractBookingDraft>>) => object
	) {
		const userId = c.var.user?.id ?? "";
		if (running.has(userId)) {
			throw new AppError(409, "CONFLICT", "A draft is already being generated");
		}
		running.add(userId);
		const started = Date.now();
		try {
			const today = new Intl.DateTimeFormat("en-CA", {
				timeZone: "Africa/Tripoli",
			}).format(new Date());
			const extractOptions: ExtractOptions = {
				env: credentials(),
				schema: input.schema === "loose" ? looseJsonSchema() : undefined,
				timeoutMs: input.timeoutMs,
				today,
			};
			const result = await extract(input.sentence, extractOptions);
			return c.json({
				...shape(result),
				durationMs: Date.now() - started,
				today,
			});
		} catch (error) {
			if (error instanceof DemoError) {
				return errorResponse(c, error, started);
			}
			throw error;
		} finally {
			running.delete(userId);
		}
	}

	return (
		new Hono<AppEnv>()
			.use(async (c, next) => {
				// Defence in depth: even if mounted by mistake, production answers 404.
				if ((options.nodeEnv ?? process.env.NODE_ENV) === "production") {
					return c.json(errorBody("NOT_FOUND", "Route not found"), 404);
				}
				await next();
			})
			.use(loadSession)
			// Staff playground: raw output, cost, timeout and schema controls.
			.post(
				"/booking-draft",
				requirePermission({ booking: ["create-any"] }),
				async (c) => {
					const input = body.parse(await c.req.json().catch(() => ({})));
					return await run(c, input, (result) => ({
						costUsd: result.costUsd,
						draft: result.draft,
						raw: result.raw,
					}));
				}
			)
			// Member assistant on /bookings: strict schema, fixed timeout, validated draft only.
			// The draft only fills the booking form; the normal booking API and its rules
			// still decide, after the member confirms.
			.post(
				"/booking-assistant",
				requirePermission({ booking: ["create-own"] }),
				async (c) => {
					const { sentence } = assistantBody.parse(
						await c.req.json().catch(() => ({}))
					);
					return await run(
						c,
						{ schema: "strict", sentence, timeoutMs: MAX_TIMEOUT_MS },
						(result) => ({ draft: result.draft })
					);
				}
			)
	);
}
