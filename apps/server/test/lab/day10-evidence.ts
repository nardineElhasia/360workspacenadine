/**
 * Day 10 HTTP evidence: serves the real API over a real socket on the throwaway
 * `workspace360_day10_test` database and prints status codes and Set-Cookie headers.
 * Run: `npx tsx test/lab/day10-evidence.ts` (from apps/server). Test-only.
 */
import { createAuth } from "@360workspacenadine/auth";
import { user } from "@360workspacenadine/db/schema/auth";
import { resetTestDatabase } from "@360workspacenadine/db/testing";
import { serve } from "@hono/node-server";
import { eq } from "drizzle-orm";

import { createApp } from "../../src/app";
import {
	createJwtLabApp,
	decodeLabPayload,
	signLabToken,
	tamperLabToken,
} from "./jwt-lab";

const PORT = 3999;
const TOKEN_VALUE = /[=]([^;]{6})[^;]*/;
const BASE = `http://localhost:${PORT}`;
const ORIGIN = "http://localhost:3001";
const PASSWORD = "correct-horse-battery";

const db = await resetTestDatabase("workspace360_day10_test");
const auth = createAuth(
	{
		BETTER_AUTH_SECRET: "test-secret-for-day10-tests-only-0123456789abcdef",
		BETTER_AUTH_URL: BASE,
		CORS_ORIGIN: ORIGIN,
	},
	db,
	[],
	{ rateLimit: false }
);
const server = serve({
	fetch: createApp({ auth, db }, { corsOrigin: ORIGIN, logRequests: false })
		.fetch,
	port: PORT,
});

async function http(
	label: string,
	path: string,
	init: { body?: unknown; cookie?: string; method?: string } = {}
) {
	const response = await fetch(`${BASE}${path}`, {
		body: init.body === undefined ? undefined : JSON.stringify(init.body),
		headers: {
			"Content-Type": "application/json",
			Origin: ORIGIN,
			...(init.cookie ? { Cookie: init.cookie } : {}),
		},
		method: init.method ?? "GET",
	});
	const cookies = response.headers.getSetCookie();
	console.log(
		`${label}\n  ${init.method ?? "GET"} ${path} → HTTP ${response.status}`
	);
	for (const cookie of cookies) {
		// Mask the token value; keep the attributes.
		console.log(`  Set-Cookie: ${cookie.replace(TOKEN_VALUE, "=$1…")}`);
	}
	return {
		cookie: cookies.map((c) => c.split(";")[0]).join("; "),
		status: response.status,
	};
}

async function makeAccount(email: string, phone: string, role: string) {
	const created = await auth.api.signUpEmail({
		body: { email, name: "Day Ten", password: PASSWORD, phone },
	});
	await db
		.update(user)
		.set({ approvalStatus: "approved", role })
		.where(eq(user.id, created.user.id));
}

await makeAccount("admin@day10.test", "+218920000001", "admin");
await makeAccount("desk@day10.test", "+218920000002", "receptionist");
await makeAccount("member@day10.test", "+218920000003", "subscriber");

const login = (email: string, password = PASSWORD) =>
	http(
		`Sign in ${email}${password === PASSWORD ? "" : " (wrong password)"}`,
		"/api/auth/sign-in/email",
		{
			body: { email, password },
			method: "POST",
		}
	);

await login("member@day10.test", "wrong-password-123");
const admin = await login("admin@day10.test");
const desk = await login("desk@day10.test");
const member = await login("member@day10.test");

await http("No cookie", "/api/v1/admin/users");
await http("Forged cookie", "/api/v1/admin/users", {
	cookie: "better-auth.session_token=forged.value",
});
await http("Subscriber on staff route", "/api/v1/reception/occupancy", {
	cookie: member.cookie,
});
await http("Receptionist on admin-only route", "/api/v1/admin/settings", {
	cookie: desk.cookie,
});
await http("Receptionist on reception route", "/api/v1/reception/occupancy", {
	cookie: desk.cookie,
});
await http("Admin on admin route", "/api/v1/admin/settings", {
	cookie: admin.cookie,
});
await http("Sign out (member)", "/api/auth/sign-out", {
	body: {},
	cookie: member.cookie,
	method: "POST",
});
await http("Old member cookie after sign-out", "/api/v1/me", {
	cookie: member.cookie,
});

// JWT lab (separate test-only app, never mounted in the production API).
const lab = createJwtLabApp("jwt-lab-secret-test-only");
const token = signLabToken(
	{
		exp: Math.floor(Date.now() / 1000) + 600,
		role: "subscriber",
		sub: "member-1",
	},
	"jwt-lab-secret-test-only"
);
const forged = tamperLabToken(token, {
	...decodeLabPayload(token),
	role: "admin",
});
console.log("\nJWT lab");
console.log("  token   :", token);
console.log("  payload :", JSON.stringify(decodeLabPayload(token)));
console.log("  forged  :", forged);
console.log("  payload :", JSON.stringify(decodeLabPayload(forged)));
for (const [label, value] of [
	["genuine subscriber token", token],
	["forged admin token", forged],
] as const) {
	// biome-ignore lint/performance/noAwaitInLoops: printed in order.
	const response = await lab.request("/lab/admin-only", {
		headers: { Authorization: `Bearer ${value}` },
	});
	console.log(`  ${label} → HTTP ${response.status} ${await response.text()}`);
}

// Brute force over a real socket with Better Auth's production limiter on, forging a new
// X-Forwarded-For on every attempt (the limit must still apply).
const LIMITED_PORT = 3998;
const limited = serve({
	fetch: createApp(
		{
			auth: createAuth(
				{
					BETTER_AUTH_SECRET:
						"test-secret-for-day10-tests-only-0123456789abcdef",
					BETTER_AUTH_URL: `http://localhost:${LIMITED_PORT}`,
					CORS_ORIGIN: ORIGIN,
				},
				db
			),
			db,
		},
		{ corsOrigin: ORIGIN, logRequests: false }
	).fetch,
	port: LIMITED_PORT,
});
const bruteForce: number[] = [];
for (const i of [1, 2, 3, 4, 5, 6]) {
	// biome-ignore lint/performance/noAwaitInLoops: attempts must be sequential.
	const response = await fetch(
		`http://localhost:${LIMITED_PORT}/api/auth/sign-in/email`,
		{
			body: JSON.stringify({
				email: "member@day10.test",
				password: `wrong-${i}-pass`,
			}),
			headers: {
				"Content-Type": "application/json",
				Origin: ORIGIN,
				"X-Forwarded-For": `198.51.100.${i}`,
			},
			method: "POST",
		}
	);
	bruteForce.push(response.status);
}
console.log(
	`\nBrute force with a forged X-Forwarded-For per attempt → ${bruteForce.join(", ")}`
);
limited.close();

server.close();
await db.$client.end();
