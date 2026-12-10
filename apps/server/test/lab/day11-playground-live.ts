/**
 * Day 11 playground, live: the real HTTP route with the real Agent SDK (token read by the
 * route from the git-ignored .env.day11, never printed) on the throwaway
 * `workspace360_day11_test` database. Prints status codes and redacted bodies only.
 * Run: npx tsx test/lab/day11-playground-live.ts
 */
import { createAuth } from "@360workspacenadine/auth";
import { user } from "@360workspacenadine/db/schema/auth";
import { bookings } from "@360workspacenadine/db/schema/bookings";
import { resetTestDatabase } from "@360workspacenadine/db/testing";
import { count, eq } from "drizzle-orm";
import { Hono } from "hono";

import { redact } from "../../demo/day11/booking-draft";
import { createDay11PlaygroundRoutes } from "../../demo/day11/http";
import { createApp } from "../../src/app";
import type { AppEnv } from "../../src/context";

const ORIGIN = "http://localhost:3001";
const db = await resetTestDatabase("workspace360_day11_test");
const auth = createAuth(
	{
		BETTER_AUTH_SECRET: "test-secret-for-day11-live-only-0123456789abcdef",
		BETTER_AUTH_URL: "http://localhost:3000",
		CORS_ORIGIN: ORIGIN,
	},
	db,
	[],
	{ rateLimit: false }
);
const app = createApp(
	{ auth, db },
	{
		corsOrigin: ORIGIN,
		devRoutes: new Hono<AppEnv>().route("/ai", createDay11PlaygroundRoutes()),
		logRequests: false,
	}
);
const post = (path: string, body: unknown, sessionCookie = "") =>
	app.request(path, {
		body: JSON.stringify(body),
		headers: {
			"Content-Type": "application/json",
			Cookie: sessionCookie,
			Origin: ORIGIN,
		},
		method: "POST",
	});

const email = "day11-live@example.test";
const password = "correct-horse-battery";
const signUp = await post("/api/auth/sign-up/email", {
	email,
	name: "Day Eleven",
	password,
	phone: "+218930000001",
});
const { user: created } = (await signUp.json()) as { user: { id: string } };
await db
	.update(user)
	.set({ approvalStatus: "approved", role: "receptionist" })
	.where(eq(user.id, created.id));
const signIn = await post("/api/auth/sign-in/email", { email, password });
const cookie = signIn.headers
	.getSetCookie()
	.map((c) => c.split(";")[0])
	.join("; ");

const [before] = await db.select({ n: count() }).from(bookings);
for (const body of [
	{ sentence: "Book me the meeting room tomorrow from 2pm to 4pm" },
	{ sentence: "I need a desk sometime next week" },
	{ schema: "loose", sentence: "Book a meeting room next Tuesday 2-4pm" },
	{ sentence: "Book the meeting room tomorrow 2-4pm", timeoutMs: 1000 },
]) {
	// Sequential on purpose: one live run at a time (the route allows one per user).
	// biome-ignore lint/performance/noAwaitInLoops: deliberate sequential live calls
	const response = await post("/api/v1/dev/ai/booking-draft", body, cookie);
	console.log(
		`\n${JSON.stringify(body)}\n-> ${response.status} ${redact(await response.text())}`
	);
}
const [after] = await db.select({ n: count() }).from(bookings);
console.log(`\nbookings before=${before?.n} after=${after?.n}`);
await db.$client.end();
