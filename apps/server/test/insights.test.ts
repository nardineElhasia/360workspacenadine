/**
 * Phase 7 read endpoints used by the interface (permissions summary, visit history,
 * reception logs, admin overview, usage report, audit viewer, member search) and desk
 * registration of subscribers by receptionists. Each is checked for its permission rule.
 */
import { createAuth } from "@360workspacenadine/auth";
import type { Database } from "@360workspacenadine/db";
import { accessEvents, visits } from "@360workspacenadine/db/schema/access";
import { user } from "@360workspacenadine/db/schema/auth";
import { staffPermissions } from "@360workspacenadine/db/schema/system";
import { resetTestDatabase, testName } from "@360workspacenadine/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { type ApiApp, createApp } from "../src/app";

const DATABASE = "workspace360_insights_test";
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

function request(
	path: string,
	init: Omit<RequestInit, "body"> & { body?: unknown; cookie?: string } = {}
) {
	const headers = new Headers(init.headers);
	headers.set("Origin", ORIGIN);
	if (init.cookie) {
		headers.set("Cookie", init.cookie);
	}
	if (init.body !== undefined) {
		headers.set("Content-Type", "application/json");
	}
	return app.request(path, {
		...init,
		body: init.body === undefined ? undefined : JSON.stringify(init.body),
		headers,
	});
}

async function signUp(
	role: Role = "subscriber",
	approval: "pending" | "approved" = "approved",
	name?: string
): Promise<Account> {
	counter += 1;
	const response = await request("/api/auth/sign-up/email", {
		body: {
			email: `insight${counter}@example.test`,
			name: name ?? testName("Insight User", counter),
			password: PASSWORD,
			phone: `+21892${String(counter).padStart(7, "0")}`,
		},
		method: "POST",
	});
	expect(response.status).toBe(200);
	const { user: created } = (await response.json()) as { user: { id: string } };
	await db
		.update(user)
		.set({ approvalStatus: approval, role })
		.where(eq(user.id, created.id));
	return { cookie: cookieHeader(response), id: created.id };
}

const body = async <T>(response: Response) => (await response.json()) as T;
const errorCode = async (response: Response) =>
	(await body<{ error: { code: string } }>(response)).error.code;

const DAY_MS = 86_400_000;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const range = (days: number) => {
	const to = new Date(Date.now() + DAY_MS);
	const from = new Date(to.getTime() - days * DAY_MS);
	return `from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}`;
};

let admin: Account;
let receptionist: Account;
let member: Account;

beforeAll(async () => {
	db = await resetTestDatabase(DATABASE);
	const auth = createAuth(config, db, [], { rateLimit: false });
	app = createApp(
		{ auth, db },
		{ corsOrigin: ORIGIN, logRequests: false, rateLimitPerMinute: 10_000 }
	);
	admin = await signUp("admin");
	receptionist = await signUp("receptionist");
	member = await signUp("subscriber", "approved", "Searchable Member");
});

afterAll(async () => {
	await db.$client.end();
});

describe("GET /me/permissions", () => {
	it("returns role, grants and the business clock; pending accounts get no grants", async () => {
		const pending = await signUp("subscriber", "pending");
		const response = await request("/api/v1/me/permissions", {
			cookie: pending.cookie,
		});
		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({
			approvalStatus: "pending",
			banned: false,
			role: "subscriber",
			staffPermissions: [],
			timeZone: expect.any(String),
		});
	});

	it("lists exactly the receptionist's grants and every grant for admins", async () => {
		await db.insert(staffPermissions).values({
			grantedBy: admin.id,
			permission: "payment.read",
			userId: receptionist.id,
		});
		const staff = await body<{ staffPermissions: string[] }>(
			await request("/api/v1/me/permissions", { cookie: receptionist.cookie })
		);
		expect(staff.staffPermissions).toEqual(["payment.read"]);
		const owner = await body<{ staffPermissions: string[] }>(
			await request("/api/v1/me/permissions", { cookie: admin.cookie })
		);
		expect(owner.staffPermissions).toHaveLength(12);
	});

	it("requires a session", async () => {
		const response = await request("/api/v1/me/permissions");
		expect(response.status).toBe(401);
	});
});

describe("visit history and reception logs", () => {
	it("returns the member's own visits only to approved accounts", async () => {
		const own = await request("/api/v1/me/visits", { cookie: member.cookie });
		expect(own.status).toBe(200);
		expect(await body<{ items: unknown[] }>(own)).toEqual({ items: [] });
		const pending = await signUp("subscriber", "pending");
		const denied = await request("/api/v1/me/visits", {
			cookie: pending.cookie,
		});
		expect(denied.status).toBe(403);
	});

	it("shows visits and access events for a manual entry, to staff only", async () => {
		// The entry flow itself is covered by attendance.test.ts; here the rows are written
		// directly so this suite only depends on the read endpoints it checks.
		const site = await body<{ id: string }>(
			await request("/api/v1/admin/devices/locations", {
				body: { code: "HQ", kind: "site", nameAr: "المقر", nameEn: "HQ" },
				cookie: admin.cookie,
				method: "POST",
			})
		);
		const point = await body<{ id: string }>(
			await request("/api/v1/admin/devices/access-points", {
				body: {
					code: "DESK",
					kind: "reception_scanner",
					locationId: site.id,
					mode: "bidirectional",
					nameAr: "الاستقبال",
					nameEn: "Desk",
				},
				cookie: admin.cookie,
				method: "POST",
			})
		);
		const [visit] = await db
			.insert(visits)
			.values({
				checkedInBy: receptionist.id,
				checkInMethod: "manual",
				locationId: site.id,
				userId: member.id,
			})
			.returning({ id: visits.id });
		await db.insert(accessEvents).values({
			accessPointId: point.id,
			actorId: receptionist.id,
			direction: "entry",
			method: "manual",
			result: "granted",
			userId: member.id,
			visitId: visit?.id,
		});

		const visitList = await request(`/api/v1/reception/visits?${range(2)}`, {
			cookie: receptionist.cookie,
		});
		expect(visitList.status).toBe(200);
		const visitItems = (
			await body<{ items: { personName: string; userId: string }[] }>(visitList)
		).items;
		expect(visitItems).toEqual([
			expect.objectContaining({
				personName: "Searchable Member",
				userId: member.id,
			}),
		]);

		const events = await request(
			`/api/v1/reception/access-events?${range(2)}`,
			{
				cookie: receptionist.cookie,
			}
		);
		expect(events.status).toBe(200);
		expect(
			(await body<{ items: { direction: string; result: string }[] }>(events))
				.items[0]
		).toMatchObject({ direction: "entry", result: "granted" });

		const mine = await body<{ items: { checkInMethod: string }[] }>(
			await request("/api/v1/me/visits", { cookie: member.cookie })
		);
		expect(mine.items).toEqual([
			expect.objectContaining({ checkInMethod: "manual" }),
		]);

		const forbidden = await request(`/api/v1/reception/visits?${range(2)}`, {
			cookie: member.cookie,
		});
		expect(forbidden.status).toBe(403);
	});

	it("refuses ranges longer than 93 days or reversed", async () => {
		const tooLong = await request(`/api/v1/reception/visits?${range(120)}`, {
			cookie: admin.cookie,
		});
		expect(tooLong.status).toBe(400);
		const now = new Date().toISOString();
		const reversed = await request(
			`/api/v1/reception/access-events?from=${encodeURIComponent(now)}&to=${encodeURIComponent(new Date(Date.now() - DAY_MS).toISOString())}`,
			{ cookie: admin.cookie }
		);
		expect(reversed.status).toBe(400);
	});
});

describe("admin insights and audit", () => {
	it("serves overview counters to admins only", async () => {
		await signUp("subscriber", "pending");
		const response = await request("/api/v1/admin/insights/overview", {
			cookie: admin.cookie,
		});
		expect(response.status).toBe(200);
		const overview = await body<{
			peopleInside: number;
			pendingApprovals: number;
		}>(response);
		expect(overview.pendingApprovals).toBeGreaterThanOrEqual(1);
		expect(overview.peopleInside).toBe(1);
		for (const account of [receptionist, member]) {
			// biome-ignore lint/performance/noAwaitInLoops: one request per role.
			const denied = await request("/api/v1/admin/insights/overview", {
				cookie: account.cookie,
			});
			expect(denied.status).toBe(403);
		}
	});

	it("reports usage per day in the business time zone", async () => {
		const response = await request(`/api/v1/admin/insights/usage?${range(7)}`, {
			cookie: admin.cookie,
		});
		expect(response.status).toBe(200);
		const usage = await body<{
			visitsByDay: { day: string; guests: number; members: number }[];
		}>(response);
		expect(usage.visitsByDay).toEqual([
			expect.objectContaining({ guests: 0, members: 1 }),
		]);
		expect(usage.visitsByDay[0]?.day).toMatch(ISO_DAY);
	});

	it("lists audit entries newest first with filters, to admins only", async () => {
		const pending = await signUp("subscriber", "pending");
		const approve = await request(`/api/v1/admin/users/${pending.id}/approve`, {
			cookie: admin.cookie,
			method: "POST",
		});
		expect(approve.status).toBe(200);
		const response = await request("/api/v1/admin/audit?action=user.approve", {
			cookie: admin.cookie,
		});
		expect(response.status).toBe(200);
		const audit = await body<{
			items: { action: string; actorName: string; entityId: string }[];
			nextBefore: number | null;
		}>(response);
		expect(audit.items[0]).toMatchObject({
			action: "user.approve",
			entityId: pending.id,
		});
		expect(audit.items.every((item) => item.action === "user.approve")).toBe(
			true
		);
		const denied = await request("/api/v1/admin/audit", {
			cookie: receptionist.cookie,
		});
		expect(denied.status).toBe(403);
		expect(await errorCode(denied)).toBe("FORBIDDEN");
	});
});

describe("member search and desk registration", () => {
	it("finds members by name, email or phone and treats wildcards literally", async () => {
		const byName = await body<{ items: { id: string }[] }>(
			await request("/api/v1/admin/users?q=searchable", {
				cookie: receptionist.cookie,
			})
		);
		expect(byName.items.map((item) => item.id)).toEqual([member.id]);
		const [stored] = await db
			.select({ phone: user.phone })
			.from(user)
			.where(eq(user.id, member.id));
		const localForm = `0${stored?.phone.slice("+218".length)}`;
		const byLocalPhone = await body<{ items: { id: string }[] }>(
			await request(`/api/v1/admin/users?q=${localForm}`, {
				cookie: receptionist.cookie,
			})
		);
		expect(byLocalPhone.items.map((item) => item.id)).toEqual([member.id]);
		const wildcard = await body<{ items: unknown[] }>(
			await request("/api/v1/admin/users?q=%25", {
				cookie: receptionist.cookie,
			})
		);
		expect(wildcard.items).toEqual([]);
		const denied = await request("/api/v1/admin/users?q=searchable", {
			cookie: member.cookie,
		});
		expect(denied.status).toBe(403);
	});

	it("lets a receptionist register a pending subscriber but never choose a role", async () => {
		const foreign = await request("/api/auth/admin/create-user", {
			body: {
				data: { phone: "+201001234567" },
				email: "foreign@example.test",
				name: "Walk In",
				password: PASSWORD,
			},
			cookie: receptionist.cookie,
			method: "POST",
		});
		expect(foreign.status).toBe(400);
		const created = await request("/api/auth/admin/create-user", {
			body: {
				data: { phone: "+218 93 000 0001" },
				email: "walk-in@example.test",
				name: "Walk In",
				password: PASSWORD,
			},
			cookie: receptionist.cookie,
			method: "POST",
		});
		expect(created.status).toBe(200);
		const [row] = await db
			.select()
			.from(user)
			.where(eq(user.email, "walk-in@example.test"));
		expect(row).toMatchObject({
			approvalStatus: "pending",
			phone: "+218930000001",
			role: "subscriber",
		});

		const escalate = await request("/api/auth/admin/create-user", {
			body: {
				data: { phone: "+218930000002" },
				email: "walk-in-2@example.test",
				name: "Walk In Two",
				password: PASSWORD,
				role: "admin",
			},
			cookie: receptionist.cookie,
			method: "POST",
		});
		expect(escalate.status).toBe(403);

		const bySubscriber = await request("/api/auth/admin/create-user", {
			body: {
				data: { phone: "+218930000003" },
				email: "walk-in-3@example.test",
				name: "Walk In Three",
				password: PASSWORD,
			},
			cookie: member.cookie,
			method: "POST",
		});
		expect(bySubscriber.status).toBe(403);
	});
});
