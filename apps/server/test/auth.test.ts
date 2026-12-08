import { createAuth } from "@360workspacenadine/auth";
import type { Database } from "@360workspacenadine/db";
import { user } from "@360workspacenadine/db/schema/auth";
import { auditLogs, notifications } from "@360workspacenadine/db/schema/system";
import { resetTestDatabase, testName } from "@360workspacenadine/db/testing";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { type ApiApp, createApp } from "../src/app";

const API_TEST_DATABASE = "workspace360_api_test";
const ORIGIN = "http://localhost:3001";
const PASSWORD = "correct-horse-battery";
const config = {
	// Test-only value; never used outside this throwaway database.
	BETTER_AUTH_SECRET: "test-secret-for-integration-tests-only-0123456789",
	BETTER_AUTH_URL: "http://localhost:3000",
	CORS_ORIGIN: ORIGIN,
};

let db: Database;
let app: ApiApp;
let counter = 0;

type Role = "admin" | "receptionist" | "subscriber";

interface Account {
	cookie: string;
	id: string;
}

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

function signUpRequest(body: Record<string, unknown>) {
	counter += 1;
	return request("/api/auth/sign-up/email", {
		body: JSON.stringify({
			email: `user${counter}@example.test`,
			name: testName("User", counter),
			password: PASSWORD,
			phone: `+21891${String(counter).padStart(7, "0")}`,
			...body,
		}),
		method: "POST",
	});
}

async function signUp(
	role: Role = "subscriber",
	approval: "pending" | "approved" | "rejected" = "pending"
): Promise<Account> {
	const response = await signUpRequest({});
	expect(response.status).toBe(200);
	const { user: created } = (await response.json()) as { user: { id: string } };
	if (role !== "subscriber" || approval !== "pending") {
		await db
			.update(user)
			.set({ approvalStatus: approval, role })
			.where(eq(user.id, created.id));
	}
	return { cookie: cookieHeader(response), id: created.id };
}

const errorCode = async (response: Response) =>
	((await response.json()) as { error: { code: string } }).error.code;

beforeAll(async () => {
	db = await resetTestDatabase(API_TEST_DATABASE);
	const auth = createAuth(config, db, [], { rateLimit: false });
	app = createApp(
		{ auth, db },
		{ corsOrigin: ORIGIN, logRequests: false, rateLimitPerMinute: 10_000 }
	);
});

afterAll(async () => {
	await db.$client.end();
});

describe("platform", () => {
	it("reports health", async () => {
		const response = await request("/api/v1/health");
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ database: "up", status: "ok" });
	});

	it("returns JSON 404 for unknown routes", async () => {
		const response = await request("/api/v1/nope");
		expect(response.status).toBe(404);
		expect(await errorCode(response)).toBe("NOT_FOUND");
	});

	it("sets security headers", async () => {
		const response = await request("/api/v1/health");
		expect(response.headers.get("x-content-type-options")).toBe("nosniff");
		expect(response.headers.get("x-frame-options")).toBe("SAMEORIGIN");
	});

	it("rate limits per client", async () => {
		const auth = createAuth(config, db, [], { rateLimit: false });
		const limited = createApp(
			{ auth, db },
			{ corsOrigin: ORIGIN, logRequests: false, rateLimitPerMinute: 2 }
		);
		const statuses: number[] = [];
		for (const _ of [1, 2, 3]) {
			// biome-ignore lint/performance/noAwaitInLoops: requests must be sequential to hit the limit.
			const response = await limited.request("/api/v1/health");
			statuses.push(response.status);
		}
		expect(statuses).toEqual([200, 200, 429]);
	});
});

describe("registration", () => {
	it("creates pending subscribers", async () => {
		const account = await signUp();
		const response = await request("/api/v1/me", { cookie: account.cookie });
		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({
			approvalStatus: "pending",
			role: "subscriber",
		});
	});

	it("rejects role and approval injected by the client", async () => {
		const response = await signUpRequest({
			approvalStatus: "approved",
			role: "admin",
		});
		expect(response.status).toBe(400);
		const [row] = await db
			.select({ id: user.id })
			.from(user)
			.where(eq(user.email, `user${counter}@example.test`));
		expect(row).toBeUndefined();
	});

	it("requires a valid phone number", async () => {
		const missing = await signUpRequest({ phone: undefined });
		expect(missing.status).toBe(400);
		const invalid = await signUpRequest({ phone: "call me" });
		expect(invalid.status).toBe(400);
	});

	it("normalizes phone numbers", async () => {
		const response = await signUpRequest({ phone: "+218 92-1234567" });
		expect(response.status).toBe(200);
		const { user: created } = (await response.json()) as {
			user: { id: string };
		};
		const [row] = await db
			.select({ phone: user.phone })
			.from(user)
			.where(eq(user.id, created.id));
		expect(row?.phone).toBe("+218921234567");
	});

	it("accepts only Libyan mobile numbers and stores them as +2189XXXXXXXX", async () => {
		for (const phone of [
			"+218212345678", // Tripoli landline
			"0962345678", // not a mobile operator prefix
			"+447700900123", // foreign
			"091234567", // one digit short
			"+2189123456789", // too long
		]) {
			// biome-ignore lint/performance/noAwaitInLoops: sequential requests keep counters simple.
			const response = await signUpRequest({ phone });
			expect(response.status).toBe(400);
			const body = (await response.json()) as {
				fields?: Record<string, unknown>;
			};
			expect(Object.keys(body.fields ?? {})).toContain("phone");
		}
		for (const [typed, stored] of [
			["0947654321", "+218947654321"],
			["٠٩٥١٢٣٤٥٦٧", "+218951234567"],
			["00218 93 111 2222", "+218931112222"],
		] as const) {
			// biome-ignore lint/performance/noAwaitInLoops: sequential requests keep counters simple.
			const response = await signUpRequest({ phone: typed });
			expect(response.status).toBe(200);
			const { user: created } = (await response.json()) as {
				user: { id: string };
			};
			const [row] = await db
				.select({ phone: user.phone })
				.from(user)
				.where(eq(user.id, created.id));
			expect(row?.phone).toBe(stored);
		}
	});

	it("accepts Arabic and Latin names but refuses digits and symbols", async () => {
		for (const name of ["Ali 2", "<script>", "--", "a"]) {
			// biome-ignore lint/performance/noAwaitInLoops: sequential requests keep counters simple.
			const response = await signUpRequest({ name });
			expect(response.status).toBe(400);
		}
		const arabic = await signUpRequest({ name: "  نردين   الحاسية " });
		expect(arabic.status).toBe(200);
		const { user: created } = (await arabic.json()) as {
			user: { name: string };
		};
		expect(created.name).toBe("نردين الحاسية");
		const latin = await signUpRequest({ name: "Mary-Jane O'Neil" });
		expect(latin.status).toBe(200);
	});

	it("refuses a whitespace-only password and a malformed email", async () => {
		const blank = await signUpRequest({ password: " ".repeat(12) });
		expect(blank.status).toBe(400);
		const email = await signUpRequest({ email: "not-an-email" });
		expect(email.status).toBe(400);
	});

	it("refuses the same number typed in another form (duplicates checked after normalization)", async () => {
		const first = await signUpRequest({ phone: "0915550177" });
		expect(first.status).toBe(200);
		for (const sameNumber of [
			"+218915550177",
			"00218 91 555 0177",
			"٠٩١٥٥٥٠١٧٧",
			"915550177",
		]) {
			// biome-ignore lint/performance/noAwaitInLoops: sequential requests keep counters simple.
			const again = await signUpRequest({ phone: sameNumber });
			expect(again.ok).toBe(false);
		}
		const [{ n } = { n: 0 }] = await db
			.select({ n: sql<number>`count(*)::int` })
			.from(user)
			.where(eq(user.phone, "+218915550177"));
		expect(n).toBe(1);
	});

	it("rejects a duplicate phone number", async () => {
		const first = await signUpRequest({ phone: "+218930000001" });
		expect(first.status).toBe(200);
		const second = await signUpRequest({ phone: "+218930000001" });
		expect(second.ok).toBe(false);
	});
});

describe("authorization", () => {
	it("rejects anonymous requests", async () => {
		const response = await request("/api/v1/me");
		expect(response.status).toBe(401);
		expect(await errorCode(response)).toBe("UNAUTHENTICATED");
	});

	it("blocks pending users from protected actions", async () => {
		const account = await signUp();
		const response = await request("/api/v1/me", {
			body: JSON.stringify({ name: "New Name" }),
			cookie: account.cookie,
			method: "PATCH",
		});
		expect(response.status).toBe(403);
		expect(await errorCode(response)).toBe("ACCOUNT_NOT_APPROVED");
	});

	it("blocks subscribers from admin routes", async () => {
		const account = await signUp("subscriber", "approved");
		const response = await request("/api/v1/admin/users", {
			cookie: account.cookie,
		});
		expect(response.status).toBe(403);
		expect(await errorCode(response)).toBe("FORBIDDEN");
	});

	it("blocks banned users", async () => {
		const account = await signUp("admin", "approved");
		await db.update(user).set({ banned: true }).where(eq(user.id, account.id));
		const response = await request("/api/v1/admin/users", {
			cookie: account.cookie,
		});
		expect(response.status).toBe(403);
	});

	it("lets receptionists list users but not decide approvals", async () => {
		const receptionist = await signUp("receptionist", "approved");
		const pending = await signUp();
		const list = await request("/api/v1/admin/users", {
			cookie: receptionist.cookie,
		});
		expect(list.status).toBe(200);
		const decide = await request(`/api/v1/admin/users/${pending.id}/approve`, {
			cookie: receptionist.cookie,
			method: "POST",
		});
		expect(decide.status).toBe(403);
	});
});

describe("Better Auth endpoints cannot bypass roles or approval", () => {
	it("stops a receptionist from creating an admin or changing roles", async () => {
		const receptionist = await signUp("receptionist", "approved");
		const target = await signUp();
		const create = await request("/api/auth/admin/create-user", {
			body: JSON.stringify({
				data: { phone: "+218950000001" },
				email: "escalate@example.test",
				name: "Escalate",
				password: PASSWORD,
				role: "admin",
			}),
			cookie: receptionist.cookie,
			method: "POST",
		});
		expect(create.status).toBe(403);
		const setRole = await request("/api/auth/admin/set-role", {
			body: JSON.stringify({ role: "admin", userId: target.id }),
			cookie: receptionist.cookie,
			method: "POST",
		});
		expect(setRole.status).toBe(403);
		const [row] = await db
			.select({ role: user.role })
			.from(user)
			.where(eq(user.id, target.id));
		expect(row?.role).toBe("subscriber");
	});

	it("keeps staff-created subscribers pending and ignores approval in the payload", async () => {
		const receptionist = await signUp("receptionist", "approved");
		const response = await request("/api/auth/admin/create-user", {
			body: JSON.stringify({
				data: { approvalStatus: "approved", phone: "+218950000002" },
				email: "walkin@example.test",
				name: "Walk In",
				password: PASSWORD,
			}),
			cookie: receptionist.cookie,
			method: "POST",
		});
		expect(response.status).toBe(200);
		const [row] = await db
			.select({ approvalStatus: user.approvalStatus, role: user.role })
			.from(user)
			.where(eq(user.email, "walkin@example.test"));
		expect(row).toEqual({ approvalStatus: "pending", role: "subscriber" });
	});

	it("does not let a user approve themselves through update-user", async () => {
		const pending = await signUp();
		const response = await request("/api/auth/update-user", {
			body: JSON.stringify({ approvalStatus: "approved", role: "admin" }),
			cookie: pending.cookie,
			method: "POST",
		});
		expect(response.ok).toBe(false);
		const [row] = await db
			.select({ approvalStatus: user.approvalStatus, role: user.role })
			.from(user)
			.where(eq(user.id, pending.id));
		expect(row).toEqual({ approvalStatus: "pending", role: "subscriber" });
	});

	it("revokes access immediately when an admin bans a user", async () => {
		const admin = await signUp("admin", "approved");
		const member = await signUp("subscriber", "approved");
		const ban = await request("/api/auth/admin/ban-user", {
			body: JSON.stringify({ userId: member.id }),
			cookie: admin.cookie,
			method: "POST",
		});
		expect(ban.status).toBe(200);
		const me = await request("/api/v1/me", { cookie: member.cookie });
		expect(me.status).toBe(401);
	});
});

describe("approval workflow", () => {
	it("approves a pending subscriber with notification and audit", async () => {
		const admin = await signUp("admin", "approved");
		const pending = await signUp();
		const response = await request(
			`/api/v1/admin/users/${pending.id}/approve`,
			{
				body: JSON.stringify({ reason: "Documents verified" }),
				cookie: admin.cookie,
				method: "POST",
			}
		);
		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({ approvalStatus: "approved" });

		const notes = await db
			.select({ type: notifications.type })
			.from(notifications)
			.where(eq(notifications.userId, pending.id));
		expect(notes).toEqual([{ type: "account_approved" }]);

		const audit = await db
			.select({ action: auditLogs.action, actorId: auditLogs.actorId })
			.from(auditLogs)
			.where(eq(auditLogs.entityId, pending.id));
		expect(audit).toEqual([{ action: "user.approve", actorId: admin.id }]);

		const me = await request("/api/v1/me", {
			body: JSON.stringify({ locale: "en" }),
			cookie: pending.cookie,
			method: "PATCH",
		});
		expect(me.status).toBe(200);

		const again = await request(`/api/v1/admin/users/${pending.id}/approve`, {
			cookie: admin.cookie,
			method: "POST",
		});
		expect(again.status).toBe(409);
	});

	it("rejects, then allows a later approval", async () => {
		const admin = await signUp("admin", "approved");
		const pending = await signUp();
		const reject = await request(`/api/v1/admin/users/${pending.id}/reject`, {
			cookie: admin.cookie,
			method: "POST",
		});
		expect(reject.status).toBe(200);
		const approve = await request(`/api/v1/admin/users/${pending.id}/approve`, {
			cookie: admin.cookie,
			method: "POST",
		});
		expect(approve.status).toBe(200);
	});

	it("returns 404 for unknown users", async () => {
		const admin = await signUp("admin", "approved");
		const response = await request("/api/v1/admin/users/missing/approve", {
			cookie: admin.cookie,
			method: "POST",
		});
		expect(response.status).toBe(404);
	});

	it("paginates and filters the user list", async () => {
		const admin = await signUp("admin", "approved");
		await signUp();
		await signUp();
		const first = await request(
			"/api/v1/admin/users?approval=pending&limit=1",
			{ cookie: admin.cookie }
		);
		expect(first.status).toBe(200);
		const page = (await first.json()) as {
			items: { approvalStatus: string; id: string }[];
			nextCursor: string | null;
		};
		expect(page.items).toHaveLength(1);
		expect(page.items[0]?.approvalStatus).toBe("pending");
		expect(page.nextCursor).toBeTruthy();

		const second = await request(
			`/api/v1/admin/users?approval=pending&limit=1&cursor=${page.nextCursor}`,
			{ cookie: admin.cookie }
		);
		const next = (await second.json()) as { items: { id: string }[] };
		expect(next.items[0]?.id).not.toBe(page.items[0]?.id);
	});

	it("validates input", async () => {
		const admin = await signUp("admin", "approved");
		const badLimit = await request("/api/v1/admin/users?limit=0", {
			cookie: admin.cookie,
		});
		expect(badLimit.status).toBe(400);
		expect(await errorCode(badLimit)).toBe("VALIDATION");

		const badCursor = await request("/api/v1/admin/users?cursor=@@", {
			cookie: admin.cookie,
		});
		expect(badCursor.status).toBe(400);

		const unknownField = await request("/api/v1/me", {
			body: JSON.stringify({ role: "admin" }),
			cookie: admin.cookie,
			method: "PATCH",
		});
		expect(unknownField.status).toBe(400);
	});
});

describe("sign-up validation (Zod before Better Auth)", () => {
	const countUsers = async (email: string) =>
		(await db.select().from(user).where(eq(user.email, email))).length;

	it("refuses invalid fields with every reason and writes nothing", async () => {
		const email = "bad-signup@example.test";
		const response = await signUpRequest({
			email,
			name: "A",
			password: "short",
			phone: "123",
		});
		expect(response.status).toBe(400);
		const body = (await response.json()) as {
			code: string;
			fields: Record<string, string>;
		};
		expect(body.code).toBe("VALIDATION_ERROR");
		expect(Object.keys(body.fields).sort()).toEqual([
			"name",
			"password",
			"phone",
		]);
		expect(await countUsers(email)).toBe(0);
	});

	it("refuses malformed types, a bad locale and an over-long password", async () => {
		for (const patch of [
			{ email: 42 },
			{ name: ["x"] },
			{ locale: "fr" },
			{ password: "x".repeat(129) },
		]) {
			// biome-ignore lint/performance/noAwaitInLoops: sequential requests keep counters simple.
			const response = await signUpRequest(patch);
			expect(response.status).toBe(400);
		}
	});

	it("still refuses privileged fields and creates a pending subscriber when valid", async () => {
		const escalation = await signUpRequest({
			approvalStatus: "approved",
			role: "admin",
		});
		expect(escalation.status).toBe(400);
		const email = "valid-signup@example.test";
		const response = await signUpRequest({
			email,
			name: "  Valid Person  ",
			phone: "+218 91-555-0199",
		});
		expect(response.status).toBe(200);
		const [created] = await db.select().from(user).where(eq(user.email, email));
		expect(created).toMatchObject({
			approvalStatus: "pending",
			phone: "+218915550199",
			role: "subscriber",
		});
		const again = await signUpRequest({ email, phone: "+218915550198" });
		expect(again.status).toBe(422);
		expect(await countUsers(email)).toBe(1);
	});
});
