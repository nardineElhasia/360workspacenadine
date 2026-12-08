import { randomUUID } from "node:crypto";
import { createAuth } from "@360workspacenadine/auth";
import type { Database } from "@360workspacenadine/db";
import { user } from "@360workspacenadine/db/schema/auth";
import {
	creditLedger,
	subscriptions,
} from "@360workspacenadine/db/schema/billing";
import { bookings } from "@360workspacenadine/db/schema/bookings";
import {
	auditLogs,
	staffPermissions,
} from "@360workspacenadine/db/schema/system";
import {
	createSpace,
	resetTestDatabase,
	testName,
} from "@360workspacenadine/db/testing";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { type ApiApp, createApp } from "../src/app";
import {
	cancelUnpaidSubscriptions,
	grantCreditCycles,
} from "../src/jobs/handlers";

const TEST_DATABASE = "workspace360_subscriptions_test";
const ORIGIN = "http://localhost:3001";
const PASSWORD = "correct-horse-battery";
const DAY_MS = 86_400_000;
const config = {
	// Test-only value; never used outside this throwaway database.
	BETTER_AUTH_SECRET: "test-secret-for-integration-tests-only-0123456789",
	BETTER_AUTH_URL: "http://localhost:3000",
	CORS_ORIGIN: ORIGIN,
};

let db: Database;
let app: ApiApp;
let counter = 0;
let admin: Account;
let receptionist: Account;

type Role = "admin" | "receptionist" | "subscriber";

interface Account {
	cookie: string;
	id: string;
}

interface Detail {
	balances: { meeting_minutes: number; printing_pages: number };
	endsAt: string;
	id: string;
	paidDirham: number;
	planSnapshot: { code: string; priceDirham: number };
	priceDirham: number;
	renewedFromId: string | null;
	startsAt: string;
	status: string;
}

const cookieHeader = (response: Response) =>
	response.headers
		.getSetCookie()
		.map((cookie) => cookie.split(";")[0])
		.join("; ");

function call(
	path: string,
	as: Account | null,
	method = "GET",
	body?: unknown
) {
	const headers = new Headers({ Origin: ORIGIN });
	if (as) {
		headers.set("Cookie", as.cookie);
	}
	if (body !== undefined) {
		headers.set("Content-Type", "application/json");
	}
	return app.request(`/api/v1${path}`, {
		body: body === undefined ? undefined : JSON.stringify(body),
		headers,
		method,
	});
}

async function account(
	role: Role = "subscriber",
	approval: "pending" | "approved" = "approved"
): Promise<Account> {
	counter += 1;
	const response = await app.request("/api/auth/sign-up/email", {
		body: JSON.stringify({
			email: `sub${counter}@example.test`,
			name: testName("Person", counter),
			password: PASSWORD,
			phone: `+21892${String(counter).padStart(7, "0")}`,
		}),
		headers: { "Content-Type": "application/json", Origin: ORIGIN },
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

const errorCode = async (response: Response) =>
	((await response.json()) as { error: { code: string } }).error.code;

async function createPlan(overrides: Record<string, unknown> = {}) {
	counter += 1;
	const response = await call("/admin/plans", admin, "POST", {
		billingUnit: "month",
		code: `plan-${counter}`,
		credits: [
			{ amount: 300, creditType: "meeting_minutes" },
			{ amount: 50, creditType: "printing_pages" },
		],
		durationDays: 30,
		nameAr: "باقة",
		nameEn: "Plan",
		priceDirham: 500_000,
		...overrides,
	});
	expect(response.status).toBe(201);
	return (await response.json()) as { code: string; id: string };
}

async function subscribe(
	userId: string,
	planId: string,
	startsAt?: Date
): Promise<Detail> {
	const response = await call("/admin/subscriptions", admin, "POST", {
		planId,
		startsAt: startsAt?.toISOString(),
		userId,
	});
	expect(response.status).toBe(201);
	return (await response.json()) as Detail;
}

async function pay(id: string, amountDirham: number, by: Account = admin) {
	return await call(`/admin/subscriptions/${id}/payments`, by, "POST", {
		amountDirham,
		method: "cash",
	});
}

/** An approved subscriber with an active, fully paid subscription. */
async function activeSubscription(planOverrides: Record<string, unknown> = {}) {
	const subscriber = await account();
	const plan = await createPlan(planOverrides);
	const created = await subscribe(subscriber.id, plan.id);
	const response = await pay(created.id, created.priceDirham);
	expect(response.status).toBe(201);
	return { plan, subscriber, subscription: (await response.json()) as Detail };
}

beforeAll(async () => {
	db = await resetTestDatabase(TEST_DATABASE);
	const auth = createAuth(config, db, [], { rateLimit: false });
	app = createApp(
		{ auth, db },
		{ corsOrigin: ORIGIN, logRequests: false, rateLimitPerMinute: 100_000 }
	);
	admin = await account("admin");
	receptionist = await account("receptionist");
});

afterAll(async () => {
	await db.$client.end();
});

describe("plans", () => {
	it("lets only admins manage plans and validates credit policies", async () => {
		const subscriber = await account();
		const body = {
			billingUnit: "month",
			code: "denied",
			durationDays: 30,
			nameAr: "س",
			nameEn: "S",
			priceDirham: 1,
		};
		expect((await call("/admin/plans", subscriber, "POST", body)).status).toBe(
			403
		);
		expect(
			(await call("/admin/plans", receptionist, "POST", body)).status
		).toBe(403);
		const limitedWithoutMax = await call("/admin/plans", admin, "POST", {
			...body,
			credits: [
				{ amount: 10, creditType: "meeting_minutes", rollover: "limited" },
			],
		});
		expect(limitedWithoutMax.status).toBe(400);
		const plan = await createPlan({
			credits: [
				{
					amount: 10,
					creditType: "meeting_minutes",
					rollover: "limited",
					rolloverMax: 5,
					rolloverValidDays: 30,
				},
			],
		});
		const duplicate = await call("/admin/plans", admin, "POST", {
			...body,
			code: plan.code,
		});
		expect(duplicate.status).toBe(409);
	});

	it("shows inactive plans only to plan managers", async () => {
		const subscriber = await account();
		const plan = await createPlan({ isActive: false });
		const listed = async (who: Account) =>
			(
				(await (await call("/plans?includeInactive=true", who)).json()) as {
					items: { id: string }[];
				}
			).items.map((item) => item.id);
		expect(await listed(subscriber)).not.toContain(plan.id);
		expect(await listed(admin)).toContain(plan.id);
		const pending = await account("subscriber", "pending");
		expect((await call("/plans", pending)).status).toBe(403);
	});

	it("never changes the terms of existing subscriptions", async () => {
		const { plan, subscription } = await activeSubscription();
		const edit = await call(`/admin/plans/${plan.id}`, admin, "PATCH", {
			credits: [{ amount: 1, creditType: "meeting_minutes" }],
			priceDirham: 999_000,
		});
		expect(edit.status).toBe(200);
		const after = (await (
			await call(`/admin/subscriptions/${subscription.id}`, admin)
		).json()) as Detail;
		expect(after.priceDirham).toBe(500_000);
		expect(after.planSnapshot.priceDirham).toBe(500_000);
		expect(after.balances.meeting_minutes).toBe(300);
	});
});

describe("subscription lifecycle", () => {
	it("sells only to approved subscribers and only plans on sale", async () => {
		const plan = await createPlan();
		const pending = await account("subscriber", "pending");
		const staff = await account("receptionist");
		for (const userId of [pending.id, staff.id]) {
			// biome-ignore lint/performance/noAwaitInLoops: sequential assertions.
			const response = await call("/admin/subscriptions", admin, "POST", {
				planId: plan.id,
				userId,
			});
			expect(response.status).toBe(409);
		}
		const inactive = await createPlan({ isActive: false });
		const subscriber = await account();
		const response = await call("/admin/subscriptions", admin, "POST", {
			planId: inactive.id,
			userId: subscriber.id,
		});
		expect(response.status).toBe(409);
		const byReception = await call(
			"/admin/subscriptions",
			receptionist,
			"POST",
			{ planId: plan.id, userId: subscriber.id }
		);
		expect(byReception.status).toBe(403);
	});

	it("activates on full payment and grants credits once", async () => {
		const subscriber = await account();
		const plan = await createPlan();
		const created = await subscribe(subscriber.id, plan.id);
		expect(created.status).toBe("pending_payment");
		expect(created.balances.meeting_minutes).toBe(0);

		const partial = (await (await pay(created.id, 200_000)).json()) as Detail;
		expect(partial).toMatchObject({
			paidDirham: 200_000,
			status: "pending_payment",
		});
		expect((await pay(created.id, 400_000)).status).toBe(409);
		expect((await pay(created.id, 300_000, receptionist)).status).toBe(403);

		const full = (await (await pay(created.id, 300_000)).json()) as Detail;
		expect(full.status).toBe("active");
		expect(full.balances).toEqual({ meeting_minutes: 300, printing_pages: 50 });
		expect((await pay(created.id, 1)).status).toBe(409);
	});

	it("activates exactly once under concurrent full payments", async () => {
		const subscriber = await account();
		const plan = await createPlan();
		const created = await subscribe(subscriber.id, plan.id);
		const statuses = (
			await Promise.all(
				Array.from({ length: 5 }, () => pay(created.id, created.priceDirham))
			)
		).map((response) => response.status);
		expect(statuses.filter((status) => status === 201)).toHaveLength(1);
		expect(statuses.filter((status) => status === 409)).toHaveLength(4);
		const grants = await db
			.select()
			.from(creditLedger)
			.where(
				and(
					eq(creditLedger.subscriptionId, created.id),
					eq(creditLedger.reason, "grant")
				)
			);
		expect(grants).toHaveLength(2);
	});

	it("activates a free plan immediately", async () => {
		const subscriber = await account();
		const plan = await createPlan({ priceDirham: 0 });
		expect((await subscribe(subscriber.id, plan.id)).status).toBe("active");
	});

	it("refuses overlapping periods and refunds above what was received", async () => {
		const { plan, subscriber, subscription } = await activeSubscription();
		const overlap = await call("/admin/subscriptions", admin, "POST", {
			planId: plan.id,
			userId: subscriber.id,
		});
		expect(overlap.status).toBe(409);
		expect(await errorCode(overlap)).toBe("SUBSCRIPTION_OVERLAP");
		const refund = (body: number) =>
			call(`/admin/subscriptions/${subscription.id}/refunds`, admin, "POST", {
				amountDirham: body,
				method: "cash",
				note: "goodwill",
			});
		expect((await refund(500_001)).status).toBe(409);
		const refunded = (await (await refund(100_000)).json()) as Detail;
		expect(refunded.paidDirham).toBe(400_000);
		expect(refunded.status).toBe("active");
	});

	it("renews once, starting when the current period ends", async () => {
		const { subscription } = await activeSubscription();
		const attempts = await Promise.all(
			[1, 2, 3].map(() =>
				call(`/admin/subscriptions/${subscription.id}/renew`, admin, "POST")
			)
		);
		const created = attempts.filter((response) => response.status === 201);
		expect(created).toHaveLength(1);
		expect(attempts.filter((response) => response.status === 409)).toHaveLength(
			2
		);
		const renewal = (await created[0]?.json()) as Detail;
		expect(renewal.renewedFromId).toBe(subscription.id);
		expect(renewal.startsAt).toBe(subscription.endsAt);
		expect(renewal.status).toBe("pending_payment");
	});

	it("suspends, resumes and cancels with forfeiture and booking cancellation", async () => {
		const { subscriber, subscription } = await activeSubscription();
		const action = (name: string) =>
			call(`/admin/subscriptions/${subscription.id}/${name}`, admin, "POST", {
				reason: "test",
			});
		expect((await action("resume")).status).toBe(409);
		expect(((await (await action("suspend")).json()) as Detail).status).toBe(
			"suspended"
		);
		expect(((await (await action("resume")).json()) as Detail).status).toBe(
			"active"
		);

		const spaceId = await createSpace(db, 1);
		const start = new Date(Date.now() + DAY_MS);
		const [future] = await db
			.insert(bookings)
			.values({
				endsAt: new Date(start.getTime() + 3_600_000),
				spaceId,
				startsAt: start,
				subscriptionId: subscription.id,
				userId: subscriber.id,
			})
			.returning({ id: bookings.id });

		const cancelled = (await (await action("cancel")).json()) as Detail;
		expect(cancelled.status).toBe("cancelled");
		expect(cancelled.balances).toEqual({
			meeting_minutes: 0,
			printing_pages: 0,
		});
		const [booking] = await db
			.select({ status: bookings.status })
			.from(bookings)
			.where(eq(bookings.id, future?.id ?? ""));
		expect(booking?.status).toBe("cancelled");
		expect((await action("resume")).status).toBe(409);
		expect((await action("cancel")).status).toBe(409);

		const audit = await db
			.select({ action: auditLogs.action })
			.from(auditLogs)
			.where(eq(auditLogs.entityId, subscription.id));
		expect(audit.map((row) => row.action)).toEqual(
			expect.arrayContaining([
				"subscription.create",
				"payment.payment",
				"subscription.activate",
				"subscription.suspend",
				"subscription.resume",
				"subscription.cancel",
			])
		);
	});
});

describe("credits", () => {
	it("records desk usage once per request id and never below zero", async () => {
		const { subscription } = await activeSubscription();
		const requestId = randomUUID();
		const use = (amount: number, id?: string, by: Account = receptionist) =>
			call(`/admin/subscriptions/${subscription.id}/usage`, by, "POST", {
				amount,
				creditType: "printing_pages",
				requestId: id,
			});
		const first = await use(20, requestId);
		expect(first.status).toBe(201);
		const retry = await use(20, requestId);
		expect(retry.status).toBe(200);
		expect(((await retry.json()) as Detail).balances.printing_pages).toBe(30);
		const tooMuch = await use(31);
		expect(tooMuch.status).toBe(409);
		expect(await errorCode(tooMuch)).toBe("INSUFFICIENT_CREDIT");
		const subscriber = await account();
		expect((await use(1, undefined, subscriber)).status).toBe(403);
	});

	it("keeps the balance non-negative under concurrent usage", async () => {
		const { subscription } = await activeSubscription();
		const statuses = (
			await Promise.all(
				Array.from({ length: 8 }, () =>
					call(
						`/admin/subscriptions/${subscription.id}/usage`,
						receptionist,
						"POST",
						{ amount: 10, creditType: "printing_pages" }
					)
				)
			)
		).map((response) => response.status);
		expect(statuses.filter((status) => status === 201)).toHaveLength(5);
		const [row] = await db
			.select({ balance: sql<number>`sum(${creditLedger.delta})::int` })
			.from(creditLedger)
			.where(
				and(
					eq(creditLedger.subscriptionId, subscription.id),
					eq(creditLedger.creditType, "printing_pages")
				)
			);
		expect(row?.balance).toBe(0);
	});

	it("allows audited admin adjustments with a note only", async () => {
		const { subscription } = await activeSubscription();
		const adjust = (body: Record<string, unknown>, by: Account = admin) =>
			call(
				`/admin/subscriptions/${subscription.id}/adjustments`,
				by,
				"POST",
				body
			);
		expect(
			(await adjust({ creditType: "meeting_minutes", delta: 30 })).status
		).toBe(400);
		expect(
			(
				await adjust(
					{ creditType: "meeting_minutes", delta: 30, note: "x" },
					receptionist
				)
			).status
		).toBe(403);
		expect(
			(await adjust({ creditType: "meeting_minutes", delta: -301, note: "x" }))
				.status
		).toBe(409);
		const response = await adjust({
			creditType: "meeting_minutes",
			delta: 30,
			note: "compensation",
		});
		expect(((await response.json()) as Detail).balances.meeting_minutes).toBe(
			330
		);
		const audit = await db
			.select()
			.from(auditLogs)
			.where(
				and(
					eq(auditLogs.entityId, subscription.id),
					eq(auditLogs.action, "credits.adjust")
				)
			);
		expect(audit).toHaveLength(1);
	});
});

describe("subscriber self-service", () => {
	it("shows a subscriber only their own subscriptions and ledger", async () => {
		const { subscriber, subscription } = await activeSubscription();
		const other = await account();
		const mine = (await (
			await call("/me/subscriptions", subscriber)
		).json()) as {
			items: Detail[];
		};
		expect(mine.items.map((item) => item.id)).toEqual([subscription.id]);
		expect(mine.items[0]?.balances.meeting_minutes).toBe(300);

		const page = (await (
			await call(
				`/me/subscriptions/${subscription.id}/ledger?limit=1`,
				subscriber
			)
		).json()) as { items: unknown[]; nextBefore: number | null };
		expect(page.items).toHaveLength(1);
		expect(page.nextBefore).not.toBeNull();
		expect(
			(await call(`/me/subscriptions/${subscription.id}/ledger`, other)).status
		).toBe(404);
		expect(
			(await call(`/admin/subscriptions/${subscription.id}`, other)).status
		).toBe(403);
	});

	it("answers 404 for malformed and unknown ids", async () => {
		for (const path of [
			"/admin/subscriptions/not-a-uuid",
			`/admin/subscriptions/${randomUUID()}`,
			"/plans/1%27%20or%201=1",
			`/plans/${randomUUID()}`,
		]) {
			// biome-ignore lint/performance/noAwaitInLoops: sequential assertions.
			expect((await call(path, admin)).status).toBe(404);
		}
	});

	it("lets reception read subscriptions but not payments", async () => {
		const { subscriber } = await activeSubscription();
		const list = await call(
			`/admin/subscriptions?userId=${subscriber.id}`,
			receptionist
		);
		expect(list.status).toBe(200);
		expect(((await list.json()) as { items: unknown[] }).items).toHaveLength(1);
		expect((await call("/admin/payments", receptionist)).status).toBe(403);
		expect((await call("/admin/payments?limit=2", admin)).status).toBe(200);
	});
});

describe("subscription jobs", () => {
	it("grants monthly credits per completed cycle, once", async () => {
		const subscriber = await account();
		const plan = await createPlan({
			credits: [{ amount: 100, creditType: "meeting_minutes" }],
			durationDays: 90,
		});
		const created = await subscribe(
			subscriber.id,
			plan.id,
			new Date(Date.now() - 61 * DAY_MS)
		);
		await pay(created.id, created.priceDirham);
		await grantCreditCycles(db);
		await grantCreditCycles(db);
		const entries = await db
			.select({ reason: creditLedger.reason })
			.from(creditLedger)
			.where(eq(creditLedger.subscriptionId, created.id));
		expect(entries.filter((entry) => entry.reason === "renewal")).toHaveLength(
			2
		);
	});

	it("cancels unpaid subscriptions whose period ended", async () => {
		const subscriber = await account();
		const plan = await createPlan({ durationDays: 1 });
		const created = await subscribe(
			subscriber.id,
			plan.id,
			new Date(Date.now() - 2 * DAY_MS)
		);
		expect((await pay(created.id, 1)).status).toBe(409);
		await cancelUnpaidSubscriptions(db);
		const [row] = await db
			.select({ status: subscriptions.status })
			.from(subscriptions)
			.where(eq(subscriptions.id, created.id));
		expect(row?.status).toBe("cancelled");
	});
});

describe("financial permissions", () => {
	const grant = (
		staff: Account,
		permission: string,
		method = "PUT",
		by = admin
	) => call(`/admin/staff/${staff.id}/permissions/${permission}`, by, method);
	const refund = (id: string, amountDirham: number, by: Account) =>
		call(`/admin/subscriptions/${id}/refunds`, by, "POST", {
			amountDirham,
			method: "cash",
		});

	it("gives receptionists no financial access by default", async () => {
		const staff = await account("receptionist");
		const { subscription } = await activeSubscription();
		expect((await pay(subscription.id, 1, staff)).status).toBe(403);
		expect((await refund(subscription.id, 1, staff)).status).toBe(403);
		expect((await call("/admin/payments", staff)).status).toBe(403);
		const range = "from=2020-01-01T00:00:00Z&to=2020-12-31T00:00:00Z";
		expect((await call(`/admin/reports/finance?${range}`, staff)).status).toBe(
			403
		);
		const detail = (await (
			await call(`/admin/subscriptions/${subscription.id}`, staff)
		).json()) as Record<string, unknown>;
		expect(detail).not.toHaveProperty("payments");
		expect(detail).not.toHaveProperty("paidDirham");
	});

	it("separates installments from settling payments, effective immediately", async () => {
		const staff = await account("receptionist");
		const subscriber = await account();
		const plan = await createPlan();
		const created = await subscribe(subscriber.id, plan.id);

		expect((await grant(staff, "payment.installment")).status).toBe(200);
		expect((await pay(created.id, 100_000, staff)).status).toBe(201);
		expect((await pay(created.id, 400_000, staff)).status).toBe(403);

		await grant(staff, "payment.installment", "DELETE");
		expect((await pay(created.id, 100_000, staff)).status).toBe(403);

		await grant(staff, "payment.record");
		const settled = await pay(created.id, 400_000, staff);
		expect(settled.status).toBe(201);
		const body = (await settled.json()) as Record<string, unknown>;
		expect(body.status).toBe("active");
		expect(body).not.toHaveProperty("payments");

		await grant(staff, "payment.read");
		const detail = (await (
			await call(`/admin/subscriptions/${created.id}`, staff)
		).json()) as Detail;
		expect(detail.paidDirham).toBe(500_000);
		expect((await call("/admin/payments", staff)).status).toBe(200);
	});

	it("allows bounded refunds and finance reports only when granted", async () => {
		const staff = await account("receptionist");
		const { subscription } = await activeSubscription();
		await grant(staff, "payment.refund");
		expect((await refund(subscription.id, 500_001, staff)).status).toBe(409);
		expect((await refund(subscription.id, 50_000, staff)).status).toBe(201);

		await grant(staff, "report.finance");
		const from = new Date(Date.now() - 60_000).toISOString();
		const to = new Date(Date.now() + 60_000).toISOString();
		const report = await call(
			`/admin/reports/finance?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
			staff
		);
		expect(report.status).toBe(200);
		const totals = (await report.json()) as {
			netDirham: number;
			refundedDirham: number;
		};
		expect(totals.refundedDirham).toBeGreaterThanOrEqual(50_000);
		expect(totals.netDirham).toBeGreaterThan(0);
	});

	it("prevents privilege escalation", async () => {
		const staff = await account("receptionist");
		const subscriber = await account();
		const otherAdmin = await account("admin");
		expect((await grant(staff, "payment.record", "PUT", staff)).status).toBe(
			403
		);
		expect(
			(await call(`/admin/staff/${staff.id}/permissions`, staff)).status
		).toBe(403);
		expect((await grant(subscriber, "payment.read")).status).toBe(409);
		expect((await grant(otherAdmin, "payment.read")).status).toBe(409);
		expect((await grant(staff, "user.admin")).status).toBe(400);
		await expect(
			db.insert(staffPermissions).values({
				grantedBy: staff.id,
				permission: "payment.read",
				userId: staff.id,
			})
		).rejects.toThrow();

		await grant(staff, "payment.read");
		await db
			.update(user)
			.set({ role: "subscriber" })
			.where(eq(user.id, staff.id));
		const remaining = await db
			.select()
			.from(staffPermissions)
			.where(eq(staffPermissions.userId, staff.id));
		expect(remaining).toHaveLength(0);
	});

	it("audits each grant and revocation once", async () => {
		const staff = await account("receptionist");
		await grant(staff, "payment.read");
		await grant(staff, "payment.read");
		const listed = (await (
			await call(`/admin/staff/${staff.id}/permissions`, admin)
		).json()) as { items: { permission: string }[] };
		expect(listed.items.map((item) => item.permission)).toEqual([
			"payment.read",
		]);
		await grant(staff, "payment.read", "DELETE");
		await grant(staff, "payment.read", "DELETE");
		const audit = await db
			.select({ action: auditLogs.action })
			.from(auditLogs)
			.where(eq(auditLogs.entityId, staff.id));
		expect(audit.map((row) => row.action).sort()).toEqual([
			"staff.permission.grant",
			"staff.permission.revoke",
		]);
	});
});
