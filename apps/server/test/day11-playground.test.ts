/**
 * Day 11 AI Booking Playground route (development only), through real HTTP and real
 * Better Auth sessions on the throwaway `workspace360_day11_test` database. The four
 * guards run for real (`extractBookingDraft`); only the SDK `query` is faked, so no
 * token or network is needed.
 */

import { createAuth } from "@360workspacenadine/auth";
import type { Database } from "@360workspacenadine/db";
import { user } from "@360workspacenadine/db/schema/auth";
import { bookings } from "@360workspacenadine/db/schema/bookings";
import { resetTestDatabase, testName } from "@360workspacenadine/db/testing";
import type { query as sdkQuery } from "@anthropic-ai/claude-agent-sdk";
import { count, eq } from "drizzle-orm";
import { Hono } from "hono";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { extractBookingDraft } from "../demo/day11/booking-draft";
import { createDay11PlaygroundRoutes } from "../demo/day11/http";
import { type ApiApp, createApp } from "../src/app";
import type { AppEnv } from "../src/context";

const DATABASE = "workspace360_day11_test";
const ORIGIN = "http://localhost:3001";
const PASSWORD = "correct-horse-battery";
const PATH = "/api/v1/dev/ai/booking-draft";
const SECRET = "test-secret-for-day11-tests-only-0123456789abcdef";
const FAKE_TOKEN = "sk-ant-oat01-FAKEfakeFAKEfake_0123456789-abcdef";
const VALID = {
	date: "2026-12-10",
	endsAt: "2026-12-10T16:00:00+02:00",
	missingFields: [],
	spaceHint: "meeting room",
	startsAt: "2026-12-10T14:00:00+02:00",
};

type Behaviour = { output: unknown } | { error: Error } | { hang: true };

let db: Database;
let counter = 0;
let behaviour: Behaviour = { output: VALID };
let credentials: NodeJS.ProcessEnv = { CLAUDE_CODE_OAUTH_TOKEN: "test-only" };

const fakeQuery = ((params: {
	options?: { abortController?: AbortController };
}) =>
	(async function* fakeRun() {
		const current = behaviour;
		if ("error" in current) {
			throw current.error;
		}
		if ("hang" in current) {
			await new Promise<void>((_, reject) => {
				params.options?.abortController?.signal.addEventListener("abort", () =>
					reject(new Error("aborted"))
				);
			});
		}
		yield {
			structured_output: "output" in current ? current.output : undefined,
			subtype: "success",
			total_cost_usd: 0.02,
			type: "result",
		};
	})()) as unknown as typeof sdkQuery;

function buildApp(nodeEnv = "development"): ApiApp {
	const auth = createAuth(
		{
			BETTER_AUTH_SECRET: SECRET,
			BETTER_AUTH_URL: "http://localhost:3000",
			CORS_ORIGIN: ORIGIN,
		},
		db,
		[],
		{ rateLimit: false }
	);
	const playground = createDay11PlaygroundRoutes({
		credentials: () => credentials,
		extract: (sentence, options) =>
			extractBookingDraft(sentence, { ...options, queryFn: fakeQuery }),
		nodeEnv,
	});
	return createApp(
		{ auth, db },
		{
			corsOrigin: ORIGIN,
			devRoutes: new Hono<AppEnv>().route("/ai", playground),
			logRequests: false,
			rateLimitPerMinute: 100_000,
		}
	);
}

let app: ApiApp;

function request(
	path: string,
	init: { body?: unknown; cookie?: string; target?: ApiApp } = {}
) {
	const headers = new Headers({
		"Content-Type": "application/json",
		Origin: ORIGIN,
	});
	if (init.cookie) {
		headers.set("Cookie", init.cookie);
	}
	return (init.target ?? app).request(path, {
		body: JSON.stringify(init.body ?? {}),
		headers,
		method: "POST",
	});
}

async function account(role: "admin" | "receptionist" | "subscriber") {
	counter += 1;
	const email = `day11-${counter}@example.test`;
	const signUp = await request("/api/auth/sign-up/email", {
		body: {
			email,
			name: testName("Day", counter),
			password: PASSWORD,
			phone: `+21893${String(counter).padStart(7, "0")}`,
		},
	});
	expect(signUp.status).toBe(200);
	const { user: created } = (await signUp.json()) as { user: { id: string } };
	await db
		.update(user)
		.set({ approvalStatus: "approved", role })
		.where(eq(user.id, created.id));
	const signIn = await request("/api/auth/sign-in/email", {
		body: { email, password: PASSWORD },
	});
	expect(signIn.status).toBe(200);
	return signIn.headers
		.getSetCookie()
		.map((cookie) => cookie.split(";")[0])
		.join("; ");
}

const draft = (cookie: string, body: Record<string, unknown> = {}) =>
	request(PATH, {
		body: { sentence: "Book a meeting room tomorrow 2-4pm", ...body },
		cookie,
	});

interface ErrorJson {
	error: {
		code: string;
		details?: { issues?: { path: string }[]; kind: string };
		message: string;
	};
}

beforeAll(async () => {
	db = await resetTestDatabase(DATABASE);
	app = buildApp();
});

afterAll(async () => {
	await db.$client.end();
});

describe("Day 11 playground: access", () => {
	it("answers 401 without a session", async () => {
		const response = await request(PATH, { body: { sentence: "hello" } });
		expect(response.status).toBe(401);
	});

	it("answers 403 to a subscriber", async () => {
		const response = await draft(await account("subscriber"));
		expect(response.status).toBe(403);
	});

	it("answers 404 when NODE_ENV is production, even for an admin", async () => {
		const cookie = await account("admin");
		const response = await request(PATH, {
			body: { sentence: "Book a room" },
			cookie,
			target: buildApp("production"),
		});
		expect(response.status).toBe(404);
	});
});

describe("Day 11 playground: drafts and guards", () => {
	it("returns a validated draft to a receptionist and writes no booking", async () => {
		behaviour = { output: VALID };
		const [before] = await db.select({ n: count() }).from(bookings);
		const response = await draft(await account("receptionist"));
		expect(response.status).toBe(200);
		const json = (await response.json()) as {
			costUsd: number;
			draft: typeof VALID;
		};
		expect(json.draft).toEqual(VALID);
		expect(json.costUsd).toBe(0.02);
		const [after] = await db.select({ n: count() }).from(bookings);
		expect(after?.n).toBe(before?.n);
	});

	it("reports missing fields from an incomplete sentence", async () => {
		behaviour = {
			output: {
				date: null,
				endsAt: null,
				missingFields: ["date", "startsAt", "endsAt"],
				spaceHint: "desk",
				startsAt: null,
			},
		};
		const response = await draft(await account("admin"));
		expect(response.status).toBe(200);
		const json = (await response.json()) as { draft: typeof VALID };
		expect(json.draft.missingFields).toEqual(["date", "startsAt", "endsAt"]);
	});

	it("rejects invalid input with 400 before calling the SDK", async () => {
		const response = await draft(await account("admin"), { sentence: "x" });
		expect(response.status).toBe(400);
	});

	it("answers 422 with field issues when the Zod guard rejects the output", async () => {
		behaviour = {
			output: { date: "next Tuesday", endsAt: "4pm", startsAt: "2pm" },
		};
		const response = await draft(await account("admin"), { schema: "loose" });
		expect(response.status).toBe(422);
		const json = (await response.json()) as ErrorJson;
		expect(json.error.code).toBe("AI_VALIDATION");
		const paths = json.error.details?.issues?.map((issue) => issue.path);
		expect(paths).toEqual(expect.arrayContaining(["date"]));
	});

	it("answers 504 when the timeout guard aborts the run", async () => {
		behaviour = { hang: true };
		const response = await draft(await account("admin"), { timeoutMs: 1000 });
		expect(response.status).toBe(504);
		expect(((await response.json()) as ErrorJson).error.code).toBe(
			"AI_TIMEOUT"
		);
	});

	it("answers 503 when no token is configured", async () => {
		credentials = {};
		const response = await draft(await account("admin"));
		credentials = { CLAUDE_CODE_OAUTH_TOKEN: "test-only" };
		expect(response.status).toBe(503);
		expect(((await response.json()) as ErrorJson).error.code).toBe(
			"AI_NOT_CONFIGURED"
		);
	});

	it("redacts credentials from SDK errors", async () => {
		behaviour = { error: new Error(`401 Invalid bearer token ${FAKE_TOKEN}`) };
		const response = await draft(await account("admin"));
		expect(response.status).toBe(502);
		const text = await response.text();
		expect(text).not.toContain(FAKE_TOKEN);
		expect(text).toContain("AI_SDK_ERROR");
	});
});

const ASSISTANT = "/api/v1/dev/ai/booking-assistant";

describe("Day 11 booking assistant (members, /bookings)", () => {
	it("answers 401 without a session", async () => {
		const response = await request(ASSISTANT, { body: { sentence: "Book" } });
		expect(response.status).toBe(401);
	});

	it("gives an approved subscriber a validated draft only, and books nothing", async () => {
		behaviour = { output: VALID };
		const [before] = await db.select({ n: count() }).from(bookings);
		const response = await request(ASSISTANT, {
			body: { sentence: "احجز لي غرفة اجتماعات غدًا من 2 إلى 4 مساءً" },
			cookie: await account("subscriber"),
		});
		expect(response.status).toBe(200);
		const json = (await response.json()) as Record<string, unknown>;
		expect(json.draft).toEqual(VALID);
		// No raw model output or cost for members.
		expect(Object.keys(json).sort()).toEqual(["draft", "durationMs", "today"]);
		const [after] = await db.select({ n: count() }).from(bookings);
		expect(after?.n).toBe(before?.n);
	});

	it("refuses playground controls (strict body) with 400", async () => {
		const response = await request(ASSISTANT, {
			body: { schema: "loose", sentence: "Book a room", timeoutMs: 1000 },
			cookie: await account("subscriber"),
		});
		expect(response.status).toBe(400);
	});

	it("answers 403 to a subscriber who is not approved", async () => {
		const cookie = await account("subscriber");
		const [session] = await db
			.select({ id: user.id })
			.from(user)
			.where(eq(user.email, `day11-${counter}@example.test`));
		await db
			.update(user)
			.set({ approvalStatus: "pending" })
			.where(eq(user.id, session?.id ?? ""));
		const response = await request(ASSISTANT, {
			body: { sentence: "Book a room" },
			cookie,
		});
		expect(response.status).toBe(403);
	});

	it("keeps the staff playground closed to subscribers", async () => {
		const response = await draft(await account("subscriber"));
		expect(response.status).toBe(403);
	});

	it("answers 404 in production", async () => {
		const response = await request(ASSISTANT, {
			body: { sentence: "Book a room" },
			cookie: await account("subscriber"),
			target: buildApp("production"),
		});
		expect(response.status).toBe(404);
	});
});
