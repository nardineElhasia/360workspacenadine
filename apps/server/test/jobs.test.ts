import type { Database } from "@360workspacenadine/db";
import {
	creditLedger,
	subscriptions,
} from "@360workspacenadine/db/schema/billing";
import { bookings } from "@360workspacenadine/db/schema/bookings";
import { plans } from "@360workspacenadine/db/schema/catalog";
import { jobs } from "@360workspacenadine/db/schema/jobs";
import { notifications } from "@360workspacenadine/db/schema/system";
import {
	createSpace,
	createUser,
	resetTestDatabase,
} from "@360workspacenadine/db/testing";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
	closeBookings,
	expireRolloverCredits,
	expireSubscriptions,
	remindRenewals,
	warnExpiringBookings,
} from "../src/jobs/handlers";
import { claim, enqueue } from "../src/jobs/queue";
import { localDateTime, scheduleDue } from "../src/jobs/schedule";
import { runOnce } from "../src/jobs/worker";
import { withTransaction } from "../src/lib/db";

let db: Database;
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

beforeAll(async () => {
	db = await resetTestDatabase("workspace360_jobs_test");
});

afterAll(async () => {
	await db?.$client.end();
});

const minutesFromNow = (minutes: number) =>
	new Date(Date.now() + minutes * MINUTE);

async function subscription(
	userId: string,
	period: { endsAt: Date; startsAt: Date },
	credits: Record<string, unknown>[] = [],
	extra: Partial<typeof subscriptions.$inferInsert> = {}
) {
	const [plan] = await db
		.insert(plans)
		.values({
			billingUnit: "month",
			code: `plan-${userId}-${period.startsAt.getTime()}`,
			durationDays: 30,
			nameAr: "خطة",
			nameEn: "Plan",
			priceDirham: 500_000,
		})
		.returning({ id: plans.id });
	const [row] = await db
		.insert(subscriptions)
		.values({
			...period,
			planId: (plan as { id: string }).id,
			planSnapshot: { credits } as never,
			priceDirham: 500_000,
			status: "active",
			userId,
			...extra,
		})
		.returning({ id: subscriptions.id });
	return (row as { id: string }).id;
}

const countNotifications = async (userId: string, type: string) => {
	const [row] = await db
		.select({ n: sql<number>`count(*)::int` })
		.from(notifications)
		.where(
			and(
				eq(notifications.userId, userId),
				sql`${notifications.type} = ${type}`
			)
		);
	return row?.n ?? 0;
};

const balance = async (subscriptionId: string) => {
	const [row] = await db
		.select({
			total: sql<number>`coalesce(sum(${creditLedger.delta}), 0)::int`,
		})
		.from(creditLedger)
		.where(eq(creditLedger.subscriptionId, subscriptionId));
	return row?.total ?? 0;
};

describe("job queue", () => {
	it("enqueues a dedupe key only once", async () => {
		const results = await Promise.all(
			Array.from({ length: 5 }, () =>
				enqueue(db, { dedupeKey: "once:1", kind: "test.noop" })
			)
		);
		expect(results.filter(Boolean)).toHaveLength(1);
	});

	it("never gives the same job to two concurrent workers", async () => {
		await Promise.all(
			Array.from({ length: 20 }, (_, i) =>
				enqueue(db, { dedupeKey: `parallel:${i}`, kind: "test.parallel" })
			)
		);
		const batches = await Promise.all(
			Array.from({ length: 4 }, (_, i) => claim(db, `w${i}`, 10, MINUTE))
		);
		const ids = batches.flat().map((job) => job.id);
		expect(new Set(ids).size).toBe(ids.length);
		expect(ids.length).toBeGreaterThanOrEqual(20);
		await db.delete(jobs);
	});

	it("recovers a job after its worker crashed (lease expired)", async () => {
		await enqueue(db, { dedupeKey: "crash:1", kind: "test.crash" });
		const [first] = await claim(db, "crashed-worker", 1, 1);
		await new Promise((resolve) => setTimeout(resolve, 20));
		const [second] = await claim(db, "new-worker", 1, MINUTE);
		expect(second?.id).toBe(first?.id);
		expect(second?.attempts).toBe(2);
		await db.delete(jobs);
	});

	it("retries with backoff and marks a job dead after max attempts", async () => {
		await enqueue(db, {
			dedupeKey: "fail:1",
			kind: "test.fail",
			maxAttempts: 2,
		});
		const failing = {
			"test.fail": [() => Promise.reject(new Error("boom"))],
		};
		expect(await runOnce(db, { handlers: failing })).toEqual({
			failed: 1,
			succeeded: 0,
		});
		const [queued] = await db
			.select()
			.from(jobs)
			.where(eq(jobs.dedupeKey, "fail:1"));
		expect(queued?.status).toBe("queued");
		expect(queued?.lastError).toBe("boom");
		expect(queued && queued.runAt.getTime() > Date.now()).toBe(true);
		await db
			.update(jobs)
			.set({ runAt: new Date() })
			.where(eq(jobs.dedupeKey, "fail:1"));
		await runOnce(db, { handlers: failing });
		const [dead] = await db
			.select()
			.from(jobs)
			.where(eq(jobs.dedupeKey, "fail:1"));
		expect(dead?.status).toBe("dead");
		expect(dead?.attempts).toBe(2);
		await db.delete(jobs);
	});

	it("schedules each sweep once per bucket and daily jobs by Tripoli date", async () => {
		// 23:30 UTC is already the next day in Tripoli (UTC+2).
		const now = new Date("2031-05-01T23:30:00Z");
		expect(localDateTime(now, "Africa/Tripoli")).toEqual({
			date: "2031-05-02",
			time: "01:30",
		});
		const first = await scheduleDue(db, now);
		const again = await scheduleDue(db, now);
		expect(first).toContain("sweep.bookings:2031-05-01T23:30:00.000Z");
		expect(again).toEqual([]);
		const later = await scheduleDue(db, new Date("2031-05-02T07:05:00Z"));
		expect(later).toContain("daily.renewal-reminders:2031-05-02");
		expect(later).toContain("daily.qr-cleanup:2031-05-02");
		await db.delete(jobs);
	});
});

describe("business effects are idempotent", () => {
	it("sends the 15-minute booking warning once, even if the job runs again", async () => {
		const userId = await createUser(db);
		const spaceId = await createSpace(db, 5);
		await db.insert(bookings).values({
			endsAt: minutesFromNow(10),
			spaceId,
			startsAt: minutesFromNow(-50),
			status: "checked_in",
			userId,
		});
		await warnExpiringBookings(db);
		await warnExpiringBookings(db);
		expect(await countNotifications(userId, "booking_expiring")).toBe(1);
	});

	it("marks no-shows and expires checked-in bookings once", async () => {
		const [late, inside] = await Promise.all([createUser(db), createUser(db)]);
		const spaceId = await createSpace(db, 5);
		const [noShow] = await db
			.insert(bookings)
			.values({
				endsAt: minutesFromNow(30),
				spaceId,
				startsAt: minutesFromNow(-30),
				userId: late,
			})
			.returning({ id: bookings.id });
		const [overrun] = await db
			.insert(bookings)
			.values({
				endsAt: minutesFromNow(-1),
				spaceId,
				startsAt: minutesFromNow(-61),
				status: "checked_in",
				userId: inside,
			})
			.returning({ id: bookings.id });
		await closeBookings(db);
		await closeBookings(db);
		const statuses = await db
			.select({ id: bookings.id, status: bookings.status })
			.from(bookings)
			.where(
				sql`${bookings.id} in (${(noShow as { id: string }).id}, ${(overrun as { id: string }).id})`
			);
		expect(Object.fromEntries(statuses.map((b) => [b.id, b.status]))).toEqual({
			[(noShow as { id: string }).id]: "no_show",
			[(overrun as { id: string }).id]: "expired",
		});
		expect(await countNotifications(inside, "booking_expired")).toBe(1);
	});

	it("expires a subscription, carries limited credit into its renewal, once", async () => {
		const userId = await createUser(db);
		const policy = [
			{
				amount: 300,
				creditType: "meeting_minutes",
				renewal: "monthly",
				rollover: "limited",
				rolloverMax: 60,
			},
			{
				amount: 45,
				creditType: "printing_pages",
				renewal: "monthly",
				rollover: "none",
			},
		];
		const oldId = await subscription(
			userId,
			{ endsAt: minutesFromNow(-1), startsAt: new Date(Date.now() - 30 * DAY) },
			policy
		);
		const newId = await subscription(
			userId,
			{ endsAt: new Date(Date.now() + 30 * DAY), startsAt: minutesFromNow(-1) },
			policy,
			{ renewedFromId: oldId, status: "pending_payment" }
		);
		await db.insert(creditLedger).values([
			{
				creditType: "meeting_minutes",
				delta: 100,
				reason: "grant",
				subscriptionId: oldId,
			},
			{
				creditType: "printing_pages",
				delta: 20,
				reason: "grant",
				subscriptionId: oldId,
			},
		]);
		await expireSubscriptions(db);
		await expireSubscriptions(db);
		expect(await balance(oldId)).toBe(0);
		expect(await balance(newId)).toBe(60);
		const [old] = await db
			.select({ status: subscriptions.status })
			.from(subscriptions)
			.where(eq(subscriptions.id, oldId));
		expect(old?.status).toBe("expired");
		expect(await countNotifications(userId, "subscription_expired")).toBe(1);
	});

	it("lapses only the unused part of carried-over credit", async () => {
		const userId = await createUser(db);
		const subscriptionId = await subscription(userId, {
			endsAt: new Date(Date.now() + 20 * DAY),
			startsAt: new Date(Date.now() - 10 * DAY),
		});
		await db.insert(creditLedger).values([
			{
				creditType: "meeting_minutes",
				delta: 50,
				expiresAt: minutesFromNow(-1),
				idempotencyKey: `rollover:test:${subscriptionId}`,
				reason: "rollover",
				subscriptionId,
			},
			{
				creditType: "meeting_minutes",
				delta: 300,
				reason: "grant",
				subscriptionId,
			},
			{
				creditType: "meeting_minutes",
				delta: -20,
				reason: "usage",
				subscriptionId,
			},
		]);
		await expireRolloverCredits(db);
		await expireRolloverCredits(db);
		// 50 carried over, 20 used first from it → 30 lapse; 300 granted remain.
		expect(await balance(subscriptionId)).toBe(300);
	});

	it("reminds about renewal once and not when a renewal exists", async () => {
		const [due, renewed] = await Promise.all([createUser(db), createUser(db)]);
		const soon = {
			endsAt: new Date(Date.now() + DAY),
			startsAt: new Date(Date.now() - 29 * DAY),
		};
		await subscription(due, soon);
		const current = await subscription(renewed, soon);
		await subscription(
			renewed,
			{ endsAt: new Date(Date.now() + 31 * DAY), startsAt: soon.endsAt },
			[],
			{ renewedFromId: current, status: "pending_payment" }
		);
		await remindRenewals(db);
		await remindRenewals(db);
		expect(await countNotifications(due, "subscription_expiring")).toBe(1);
		expect(await countNotifications(renewed, "subscription_expiring")).toBe(0);
	});

	it("does not repeat the effect when a crashed job is retried", async () => {
		const userId = await createUser(db);
		const spaceId = await createSpace(db, 5);
		await db.insert(bookings).values({
			endsAt: minutesFromNow(5),
			spaceId,
			startsAt: minutesFromNow(-55),
			status: "checked_in",
			userId,
		});
		await enqueue(db, {
			dedupeKey: "sweep.bookings:crash",
			kind: "sweep.bookings",
		});
		// Worker 1 claims and performs the effect, then dies before completing the job.
		await claim(db, "dies", 1, 1);
		await warnExpiringBookings(db);
		await new Promise((resolve) => setTimeout(resolve, 20));
		// Worker 2 recovers the job and runs it in full.
		expect(await runOnce(db, { leaseMs: MINUTE })).toEqual({
			failed: 0,
			succeeded: 1,
		});
		expect(await countNotifications(userId, "booking_expiring")).toBe(1);
	});
});

describe("transaction retry", () => {
	it("retries the deadlock victim so both transactions complete", async () => {
		const [a, b] = await Promise.all([createUser(db), createUser(db)]);
		const lockBoth = (first: string, second: string) =>
			withTransaction(db, async (tx) => {
				await tx.execute(
					sql`select 1 from "user" where id = ${first} for update`
				);
				await tx.execute(sql`select pg_sleep(0.2)`);
				await tx.execute(
					sql`select 1 from "user" where id = ${second} for update`
				);
				return "done";
			});
		const results = await Promise.all([lockBoth(a, b), lockBoth(b, a)]);
		expect(results).toEqual(["done", "done"]);
	});
});
