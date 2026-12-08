/**
 * Day 10: authentication, staff route locking and the JWT lab, verified with real HTTP
 * requests (status codes and Set-Cookie headers) against the throwaway
 * `workspace360_day10_test` database.
 */
import { createAuth } from "@360workspacenadine/auth";
import type { Database } from "@360workspacenadine/db";
import { session, user } from "@360workspacenadine/db/schema/auth";
import { resetTestDatabase, testName } from "@360workspacenadine/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { type ApiApp, createApiRoutes, createApp } from "../src/app";
import { resolveClientIp } from "../src/lib/client-ip";
import {
	createJwtLabApp,
	decodeLabPayload,
	signLabToken,
	tamperLabToken,
} from "./lab/jwt-lab";

const DATABASE = "workspace360_day10_test";
const ORIGIN = "http://localhost:3001";
const PASSWORD = "correct-horse-battery";
const SESSION_COOKIE = "better-auth.session_token";
const DUMMY_ID = "00000000-0000-4000-8000-000000000000";
const PARAM = /:(\w+)(\{([^}]*)\})?/g;
const MAX_AGE = /Max-Age=\d+/;
const EXPIRED = /Max-Age=0/;
/** Better Auth stores scrypt as `<salt hex>:<key hex>`. */
const SCRYPT_HASH = /^[0-9a-f]+:[0-9a-f]+$/;
const STAFF_PATH = /^\/(admin|reception)(\/|$)/;
// Test-only value; never used outside this throwaway database.
const SECRET = "test-secret-for-day10-tests-only-0123456789abcdef";
const config = {
	BETTER_AUTH_SECRET: SECRET,
	BETTER_AUTH_URL: "http://localhost:3000",
	CORS_ORIGIN: ORIGIN,
};

/**
 * Staff routes a receptionist WITHOUT any financial grant may use (role permissions in
 * packages/auth/src/permissions.ts). Every other /admin route must answer 403.
 */
const RECEPTIONIST_ROLE_ROUTES = new Set([
	"GET /admin/users",
	"GET /admin/subscriptions",
	"GET /admin/subscriptions/:id",
	"GET /admin/subscriptions/:id/ledger",
	"POST /admin/subscriptions/:id/usage",
	"GET /admin/users/:id/standing",
]);

let db: Database;
let app: ApiApp;
let counter = 0;

type Role = "admin" | "receptionist" | "subscriber";
interface Account {
	cookie: string;
	email: string;
	id: string;
}

const sessionCookie = (response: Response) =>
	response.headers
		.getSetCookie()
		.find((cookie) => cookie.startsWith(`${SESSION_COOKIE}=`));

const cookieHeader = (response: Response) =>
	response.headers
		.getSetCookie()
		.map((cookie) => cookie.split(";")[0])
		.join("; ");

function request(path: string, init: RequestInit & { cookie?: string } = {}) {
	const headers = new Headers(init.headers);
	headers.set("Origin", ORIGIN);
	if (init.cookie) {
		headers.set("Cookie", init.cookie);
	}
	if (init.body) {
		headers.set("Content-Type", "application/json");
	}
	return app.request(path, { ...init, headers });
}

const signIn = (email: string, password: string) =>
	request("/api/auth/sign-in/email", {
		body: JSON.stringify({ email, password }),
		method: "POST",
	});

/** Registers through the API, sets role/approval in the DB, then signs in for a fresh cookie. */
async function account(role: Role): Promise<Account> {
	counter += 1;
	const email = `day10-${counter}@example.test`;
	const signUp = await request("/api/auth/sign-up/email", {
		body: JSON.stringify({
			email,
			name: testName("Day", counter),
			password: PASSWORD,
			phone: `+21892${String(counter).padStart(7, "0")}`,
		}),
		method: "POST",
	});
	expect(signUp.status).toBe(200);
	const { user: created } = (await signUp.json()) as { user: { id: string } };
	await db
		.update(user)
		.set({ approvalStatus: "approved", role })
		.where(eq(user.id, created.id));
	const response = await signIn(email, PASSWORD);
	expect(response.status).toBe(200);
	return { cookie: cookieHeader(response), email, id: created.id };
}

/** Every /admin and /reception route of the real API, with concrete sample paths. */
function staffRoutes() {
	const seen = new Set<string>();
	const routes: { key: string; method: string; path: string }[] = [];
	for (const route of createApiRoutes(1).routes) {
		const key = `${route.method} ${route.path}`;
		if (
			route.method === "ALL" ||
			!STAFF_PATH.test(route.path) ||
			seen.has(key)
		) {
			continue;
		}
		seen.add(key);
		const path = route.path.replace(PARAM, (_m, name: string, _g, choices) => {
			if (choices) {
				return String(choices).split("|")[0] ?? "";
			}
			return name === "permission" ? "payment.read" : DUMMY_ID;
		});
		routes.push({ key, method: route.method, path: `/api/v1${path}` });
	}
	return routes;
}

const call = (route: { method: string; path: string }, cookie?: string) =>
	request(route.path, {
		body: route.method === "GET" ? undefined : "{}",
		cookie,
		method: route.method,
	});

beforeAll(async () => {
	db = await resetTestDatabase(DATABASE);
	const auth = createAuth(config, db, [], { rateLimit: false });
	app = createApp(
		{ auth, db },
		{ corsOrigin: ORIGIN, logRequests: false, rateLimitPerMinute: 100_000 }
	);
});

afterAll(async () => {
	await db.$client.end();
});

describe("Day 10 task 1: authentication and cookies", () => {
	it("signs in with a valid session cookie: HttpOnly, Secure, SameSite=Lax", async () => {
		const member = await account("subscriber");
		const response = await signIn(member.email, PASSWORD);
		expect(response.status).toBe(200);
		const cookie = sessionCookie(response) ?? "";
		expect(cookie).not.toBe("");
		expect(cookie).toContain("HttpOnly");
		expect(cookie).toContain("Secure");
		expect(cookie).toContain("SameSite=Lax");
		expect(cookie).toContain("Path=/");
		expect(cookie).toMatch(MAX_AGE);
		// The cookie authenticates the API.
		const me = await request("/api/v1/me", {
			cookie: cookie.split(";")[0],
		});
		expect(me.status).toBe(200);
		expect(((await me.json()) as { id: string }).id).toBe(member.id);
	});

	it("uses the __Secure- prefixed Secure cookie on an HTTPS production URL", async () => {
		const httpsAuth = createAuth(
			{ ...config, BETTER_AUTH_URL: "https://api.example.test" },
			db,
			[],
			{ rateLimit: false }
		);
		const httpsApp = createApp(
			{ auth: httpsAuth, db },
			{ corsOrigin: ORIGIN, logRequests: false }
		);
		const member = await account("subscriber");
		const response = await httpsApp.request(
			"https://api.example.test/api/auth/sign-in/email",
			{
				body: JSON.stringify({ email: member.email, password: PASSWORD }),
				headers: { "Content-Type": "application/json", Origin: ORIGIN },
				method: "POST",
			}
		);
		expect(response.status).toBe(200);
		const cookie =
			response.headers
				.getSetCookie()
				.find((c) => c.startsWith(`__Secure-${SESSION_COOKIE}=`)) ?? "";
		expect(cookie).toContain("Secure");
		expect(cookie).toContain("HttpOnly");
		expect(cookie).toContain("SameSite=Lax");
	});

	it("stores passwords hashed (scrypt), never in plain text", async () => {
		const member = await account("subscriber");
		const rows = await db.query.account.findMany({
			where: { userId: member.id },
		});
		expect(rows).toHaveLength(1);
		expect(rows[0]?.password).not.toContain(PASSWORD);
		expect(rows[0]?.password).toMatch(SCRYPT_HASH);
	});

	it("answers 401 to a wrong password and creates no session", async () => {
		const member = await account("subscriber");
		const before = await db.$count(session, eq(session.userId, member.id));
		const response = await signIn(member.email, "wrong-password-123");
		expect(response.status).toBe(401);
		expect(sessionCookie(response)).toBeUndefined();
		expect(await db.$count(session, eq(session.userId, member.id))).toBe(
			before
		);
		// An unknown e-mail gets the same answer (no account enumeration).
		const unknown = await signIn("nobody@example.test", "wrong-password-123");
		expect(unknown.status).toBe(401);
		expect(sessionCookie(unknown)).toBeUndefined();
	});

	it("sign-out deletes the session; the old cookie is then refused", async () => {
		const member = await account("subscriber");
		const before = await db.$count(session, eq(session.userId, member.id));
		const out = await request("/api/auth/sign-out", {
			body: "{}",
			cookie: member.cookie,
			method: "POST",
		});
		expect(out.status).toBe(200);
		// The browser is told to drop the cookie…
		expect(sessionCookie(out)).toMatch(EXPIRED);
		// …and that session's row is gone (other devices keep theirs), so a copied cookie no longer works.
		expect(await db.$count(session, eq(session.userId, member.id))).toBe(
			before - 1
		);
		const me = await request("/api/v1/me", { cookie: member.cookie });
		expect(me.status).toBe(401);
	});
});

describe("Day 10 task 2: staff routes are locked on the server", () => {
	const routes = staffRoutes();

	it("covers every admin and reception endpoint", () => {
		expect(routes.length).toBeGreaterThan(80);
	});

	it("no session cookie → 401 on every staff route", async () => {
		const failures: string[] = [];
		for (const route of routes) {
			// biome-ignore lint/performance/noAwaitInLoops: one request per route, kept readable.
			const response = await call(route);
			if (response.status !== 401) {
				failures.push(`${route.key} → ${response.status}`);
			}
		}
		expect(failures).toEqual([]);
	});

	it("forged or modified session cookie → 401 on every staff route", async () => {
		const admin = await account("admin");
		const value =
			admin.cookie.split("=").slice(1).join("=").split(";")[0] ?? "";
		const [token, signature] = decodeURIComponent(value).split(".");
		const forgeries = [
			`${SESSION_COOKIE}=forged-token-value`,
			// Valid token, signature replaced.
			`${SESSION_COOKIE}=${encodeURIComponent(`${token}.${"A".repeat(43)}=`)}`,
			// Signature kept, token changed by one character.
			`${SESSION_COOKIE}=${encodeURIComponent(`${token?.slice(0, -1)}x.${signature}`)}`,
		];
		const failures: string[] = [];
		for (const forged of forgeries) {
			for (const route of routes) {
				// biome-ignore lint/performance/noAwaitInLoops: sequential for clear failures.
				const response = await call(route, forged);
				if (response.status !== 401) {
					failures.push(
						`${forged.slice(0, 40)} ${route.key} → ${response.status}`
					);
				}
			}
		}
		expect(failures).toEqual([]);
		// The genuine cookie still works (the forgeries were the only difference).
		expect(
			(await request("/api/v1/admin/users", { cookie: admin.cookie })).status
		).toBe(200);
	});

	it("approved subscriber → 403 on every staff route", async () => {
		const member = await account("subscriber");
		const failures: string[] = [];
		for (const route of routes) {
			// biome-ignore lint/performance/noAwaitInLoops: sequential for clear failures.
			const response = await call(route, member.cookie);
			if (response.status !== 403) {
				failures.push(`${route.key} → ${response.status}`);
			}
		}
		expect(failures).toEqual([]);
	});

	it("receptionist without grants → 403 on every admin-only route", async () => {
		const desk = await account("receptionist");
		const adminOnly = routes.filter(
			(route) =>
				route.path.startsWith("/api/v1/admin") &&
				!RECEPTIONIST_ROLE_ROUTES.has(route.key)
		);
		expect(adminOnly.length).toBeGreaterThan(50);
		const failures: string[] = [];
		for (const route of adminOnly) {
			// biome-ignore lint/performance/noAwaitInLoops: sequential for clear failures.
			const response = await call(route, desk.cookie);
			if (response.status !== 403) {
				failures.push(`${route.key} → ${response.status}`);
			}
		}
		expect(failures).toEqual([]);
	});

	it("receptionist cannot escalate through Better Auth admin endpoints", async () => {
		const desk = await account("receptionist");
		const member = await account("subscriber");
		const setRole = await request("/api/auth/admin/set-role", {
			body: JSON.stringify({ role: "admin", userId: desk.id }),
			cookie: desk.cookie,
			method: "POST",
		});
		expect(setRole.status).toBe(403);
		const createAdmin = await request("/api/auth/admin/create-user", {
			body: JSON.stringify({
				data: { phone: "+218925550001" },
				email: "escalate@example.test",
				name: "Escalation Test",
				password: PASSWORD,
				role: "admin",
			}),
			cookie: desk.cookie,
			method: "POST",
		});
		expect(createAdmin.status).toBe(403);
		const impersonate = await request("/api/auth/admin/impersonate-user", {
			body: JSON.stringify({ userId: member.id }),
			cookie: desk.cookie,
			method: "POST",
		});
		expect(impersonate.status).toBe(403);
		const [row] = await db
			.select({ role: user.role })
			.from(user)
			.where(eq(user.id, desk.id));
		expect(row?.role).toBe("receptionist");
		expect(await db.$count(user, eq(user.email, "escalate@example.test"))).toBe(
			0
		);
	});

	it("correct role and permission → authorized", async () => {
		const admin = await account("admin");
		const desk = await account("receptionist");
		for (const path of [
			"/api/v1/admin/users",
			"/api/v1/admin/settings",
			"/api/v1/admin/audit",
		]) {
			// biome-ignore lint/performance/noAwaitInLoops: a few sequential checks.
			expect((await request(path, { cookie: admin.cookie })).status).toBe(200);
		}
		for (const path of [
			"/api/v1/reception/occupancy",
			"/api/v1/reception/open-visits",
			"/api/v1/admin/subscriptions",
		]) {
			// biome-ignore lint/performance/noAwaitInLoops: a few sequential checks.
			expect((await request(path, { cookie: desk.cookie })).status).toBe(200);
		}
	});

	it("database-backed grants apply immediately, without signing in again", async () => {
		const admin = await account("admin");
		const desk = await account("receptionist");
		const payments = () =>
			request("/api/v1/admin/payments", { cookie: desk.cookie });
		const grant = `/api/v1/admin/staff/${desk.id}/permissions/payment.read`;
		expect((await payments()).status).toBe(403);
		expect(
			(await request(grant, { cookie: admin.cookie, method: "PUT" })).status
		).toBe(200);
		expect((await payments()).status).toBe(200);
		expect(
			(await request(grant, { cookie: admin.cookie, method: "DELETE" })).status
		).toBe(200);
		expect((await payments()).status).toBe(403);
	});

	it("role change in the database applies on the next request", async () => {
		const desk = await account("receptionist");
		expect(
			(await request("/api/v1/reception/occupancy", { cookie: desk.cookie }))
				.status
		).toBe(200);
		await db
			.update(user)
			.set({ role: "subscriber" })
			.where(eq(user.id, desk.id));
		expect(
			(await request("/api/v1/reception/occupancy", { cookie: desk.cookie }))
				.status
		).toBe(403);
	});

	it("expired session → 401", async () => {
		const admin = await account("admin");
		await db
			.update(session)
			.set({ expiresAt: new Date(Date.now() - 60_000) })
			.where(eq(session.userId, admin.id));
		const response = await request("/api/v1/admin/users", {
			cookie: admin.cookie,
		});
		expect(response.status).toBe(401);
	});

	it("revoked session (admin revokes all sessions) → 401", async () => {
		const admin = await account("admin");
		const desk = await account("receptionist");
		expect(
			(await request("/api/v1/reception/occupancy", { cookie: desk.cookie }))
				.status
		).toBe(200);
		const revoke = await request("/api/auth/admin/revoke-user-sessions", {
			body: JSON.stringify({ userId: desk.id }),
			cookie: admin.cookie,
			method: "POST",
		});
		expect(revoke.status).toBe(200);
		expect(
			(await request("/api/v1/reception/occupancy", { cookie: desk.cookie }))
				.status
		).toBe(401);
	});
});

describe("Day 10 task 3: JWT lab (test-only, not production auth)", () => {
	const LAB_SECRET = "jwt-lab-secret-test-only";
	const lab = createJwtLabApp(LAB_SECRET);
	const callLab = (token: string) =>
		lab.request("/lab/admin-only", {
			headers: { Authorization: `Bearer ${token}` },
		});
	const exp = Math.floor(Date.now() / 1000) + 600;

	it("a genuine admin token is accepted and a genuine subscriber token gets 403", async () => {
		expect(
			(
				await callLab(
					signLabToken({ exp, role: "admin", sub: "a" }, LAB_SECRET)
				)
			).status
		).toBe(200);
		expect(
			(
				await callLab(
					signLabToken({ exp, role: "subscriber", sub: "s" }, LAB_SECRET)
				)
			).status
		).toBe(403);
	});

	it("changing role subscriber → admin without re-signing is rejected with 401", async () => {
		const token = signLabToken(
			{ exp, role: "subscriber", sub: "s" },
			LAB_SECRET
		);
		const payload = decodeLabPayload(token);
		expect(payload.role).toBe("subscriber");
		const forged = tamperLabToken(token, { ...payload, role: "admin" });
		expect(decodeLabPayload(forged).role).toBe("admin");
		const response = await callLab(forged);
		expect(response.status).toBe(401);
		expect(await response.json()).toEqual({ error: { code: "INVALID_TOKEN" } });
	});

	it("rejects alg=none, a wrong key, an expired token and a missing token", async () => {
		const [, payload] = signLabToken(
			{ exp, role: "admin", sub: "a" },
			LAB_SECRET
		).split(".");
		const none = `${Buffer.from('{"alg":"none","typ":"JWT"}').toString("base64url")}.${payload}.`;
		expect((await callLab(none)).status).toBe(401);
		expect(
			(
				await callLab(
					signLabToken({ exp, role: "admin", sub: "a" }, "other-key")
				)
			).status
		).toBe(401);
		expect(
			(
				await callLab(
					signLabToken({ exp: 1, role: "admin", sub: "a" }, LAB_SECRET)
				)
			).status
		).toBe(401);
		expect((await lab.request("/lab/admin-only")).status).toBe(401);
	});

	it("is not reachable through the production API", async () => {
		expect((await request("/lab/admin-only")).status).toBe(404);
		expect((await request("/api/v1/lab/admin-only")).status).toBe(404);
	});
});

describe("Day 10 cycle 2: brute-force limit cannot be bypassed with X-Forwarded-For", () => {
	const attempts = async (
		target: ApiApp,
		forwardedFor: (i: number) => string | undefined
	) => {
		const statuses: number[] = [];
		for (const i of [0, 1, 2, 3, 4, 5, 6, 7]) {
			const headers: Record<string, string> = {
				"Content-Type": "application/json",
				Origin: ORIGIN,
			};
			const xff = forwardedFor(i);
			if (xff) {
				headers["X-Forwarded-For"] = xff;
			}
			// biome-ignore lint/performance/noAwaitInLoops: attempts must be sequential.
			const response = await target.request("/api/auth/sign-in/email", {
				body: JSON.stringify({
					email: "victim@example.test",
					password: `wrong-${i}-pass`,
				}),
				headers,
				method: "POST",
			});
			statuses.push(response.status);
		}
		return statuses;
	};
	// Production setting: Better Auth's own limiter on (sign-in: 3 per 10 s per client).
	const limitedApp = (trustedProxyHops?: number) =>
		createApp(
			{ auth: createAuth(config, db), db },
			{ corsOrigin: ORIGIN, logRequests: false, trustedProxyHops }
		);
	const LIMITED = [401, 401, 401, 429, 429, 429, 429, 429];

	it("a forged, changing X-Forwarded-For no longer resets the sign-in limit", async () => {
		expect(await attempts(limitedApp(), (i) => `198.51.100.${i}`)).toEqual(
			LIMITED
		);
	});

	it("behind one trusted proxy, the proxy-appended address is the client", async () => {
		// Same real client (203.0.113.9) prepending a different forged address each time.
		expect(
			await attempts(limitedApp(1), (i) => `10.0.0.${i}, 203.0.113.9`)
		).toEqual(LIMITED);
		// Two different real clients keep separate limits.
		const proxied = limitedApp(1);
		const first = await attempts(proxied, () => "203.0.113.10");
		const second = await attempts(proxied, () => "203.0.113.11");
		expect(first).toEqual(LIMITED);
		expect(second).toEqual(LIMITED);
	});

	it("resolves the client address from the chain and the trusted hop count", () => {
		expect(resolveClientIp("1.1.1.1", "10.0.0.2", 0)).toBe("10.0.0.2");
		expect(resolveClientIp("6.6.6.6, 1.1.1.1", "10.0.0.2", 1)).toBe("1.1.1.1");
		expect(resolveClientIp(undefined, "10.0.0.2", 1)).toBe("10.0.0.2");
		expect(resolveClientIp(undefined, undefined, 0)).toBe("unknown");
	});
});
