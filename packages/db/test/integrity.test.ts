import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { Database } from "../src/index";
import { qrTokens, visits } from "../src/schema/access";
import { user } from "../src/schema/auth";
import { creditLedger, subscriptions } from "../src/schema/billing";
import { bookings } from "../src/schema/bookings";
import { plans } from "../src/schema/catalog";
import {
	createSpace,
	createUser,
	pgError,
	resetTestDatabase,
} from "../src/testing";

const UNIQUE_VIOLATION = "23505";
const CHECK_VIOLATION = "23514";
const EXCLUSION_VIOLATION = "23P01";
const INSUFFICIENT_PRIVILEGE = "42501";

const day = (offset: number) => ({
	endsAt: new Date(Date.UTC(2030, 0, 1 + offset, 22)),
	startsAt: new Date(Date.UTC(2030, 0, offset, 22)),
});

let db: Database;

beforeAll(async () => {
	db = await resetTestDatabase();
});

afterAll(async () => {
	await db?.$client.end();
});

describe("booking capacity (database-enforced)", () => {
	it("lets exactly one of two simultaneous requests take a single-capacity space", async () => {
		const spaceId = await createSpace(db, 1);
		const [first, second] = await Promise.all([createUser(db), createUser(db)]);
		const results = await Promise.all(
			[first, second].map((userId) =>
				pgError(db.insert(bookings).values({ ...day(1), spaceId, userId }))
			)
		);
		expect(results.filter((result) => result === null)).toHaveLength(1);
		expect(results.find((result) => result !== null)).toEqual({
			code: EXCLUSION_VIOLATION,
			constraint: "bookings_capacity",
		});
	});

	it("never exceeds capacity when many users race for the last seat", async () => {
		const capacity = 3;
		const spaceId = await createSpace(db, capacity);
		const users = await Promise.all(
			Array.from({ length: 8 }, () => createUser(db))
		);
		await db
			.insert(bookings)
			.values(
				users.slice(0, 2).map((userId) => ({ ...day(2), spaceId, userId }))
			);
		const results = await Promise.all(
			users
				.slice(2)
				.map((userId) =>
					pgError(db.insert(bookings).values({ ...day(2), spaceId, userId }))
				)
		);
		expect(results.filter((result) => result === null)).toHaveLength(1);
		const [totals] = await db
			.select({ total: sql<number>`count(*)::int` })
			.from(bookings)
			.where(eq(bookings.spaceId, spaceId));
		expect(totals?.total).toBe(capacity);
	});

	it("frees capacity when a booking is cancelled", async () => {
		const spaceId = await createSpace(db, 1);
		const [first, second] = await Promise.all([createUser(db), createUser(db)]);
		const [booking] = await db
			.insert(bookings)
			.values({ ...day(3), spaceId, userId: first })
			.returning({ id: bookings.id });
		await db
			.update(bookings)
			.set({ cancelledAt: new Date(), status: "cancelled" })
			.where(eq(bookings.id, (booking as { id: string }).id));
		expect(
			await pgError(
				db.insert(bookings).values({ ...day(3), spaceId, userId: second })
			)
		).toBeNull();
	});

	it("allows back-to-back slots (half-open periods)", async () => {
		const spaceId = await createSpace(db, 1);
		const [first, second] = await Promise.all([createUser(db), createUser(db)]);
		const nine = new Date("2030-02-01T09:00:00Z");
		const ten = new Date("2030-02-01T10:00:00Z");
		const eleven = new Date("2030-02-01T11:00:00Z");
		await db
			.insert(bookings)
			.values({ endsAt: ten, spaceId, startsAt: nine, userId: first });
		expect(
			await pgError(
				db
					.insert(bookings)
					.values({ endsAt: eleven, spaceId, startsAt: ten, userId: second })
			)
		).toBeNull();
	});

	it("rejects bookings on an inactive space", async () => {
		const spaceId = await createSpace(db, 5, false);
		const userId = await createUser(db);
		expect(
			await pgError(db.insert(bookings).values({ ...day(4), spaceId, userId }))
		).toEqual({ code: CHECK_VIOLATION, constraint: "bookings_space_active" });
	});
});

describe("booking rules", () => {
	it("stops one person holding overlapping bookings in different spaces", async () => {
		const [spaceA, spaceB] = await Promise.all([
			createSpace(db, 5),
			createSpace(db, 5),
		]);
		const userId = await createUser(db);
		await db.insert(bookings).values({ ...day(5), spaceId: spaceA, userId });
		expect(
			await pgError(
				db.insert(bookings).values({ ...day(5), spaceId: spaceB, userId })
			)
		).toEqual({
			code: EXCLUSION_VIOLATION,
			constraint: "bookings_no_user_overlap",
		});
	});

	it("rejects a period that ends before it starts", async () => {
		const spaceId = await createSpace(db, 1);
		const userId = await createUser(db);
		const { startsAt, endsAt } = day(6);
		expect(
			await pgError(
				db
					.insert(bookings)
					.values({ endsAt: startsAt, spaceId, startsAt: endsAt, userId })
			)
		).toMatchObject({ code: CHECK_VIOLATION });
	});
});

describe("subscriptions and credits", () => {
	const createSubscription = async (userId: string) => {
		const [plan] = await db
			.insert(plans)
			.values({
				billingUnit: "month",
				code: `plan-${userId}`,
				durationDays: 30,
				nameAr: "خطة",
				nameEn: "Plan",
				priceDirham: 500_000,
			})
			.returning();
		const { startsAt, endsAt } = day(7);
		const [subscription] = await db
			.insert(subscriptions)
			.values({
				endsAt,
				planId: (plan as { id: string }).id,
				planSnapshot: {
					billingUnit: "month",
					code: "plan",
					credits: [],
					durationDays: 30,
					internetMbps: null,
					maxActiveBookings: null,
					maxAdvanceDays: null,
					nameAr: "خطة",
					nameEn: "Plan",
					priceDirham: 500_000,
				},
				priceDirham: 500_000,
				startsAt,
				status: "active",
				userId,
			})
			.returning({ id: subscriptions.id, planId: subscriptions.planId });
		return subscription as { id: string; planId: string };
	};

	it("allows only one active subscription per user", async () => {
		const userId = await createUser(db);
		const { planId } = await createSubscription(userId);
		const { startsAt, endsAt } = day(8);
		expect(
			await pgError(
				db.insert(subscriptions).values({
					endsAt,
					planId,
					planSnapshot: {} as never,
					priceDirham: 0,
					startsAt,
					status: "active",
					userId,
				})
			)
		).toEqual({
			code: UNIQUE_VIOLATION,
			constraint: "subscriptions_one_active_per_user_idx",
		});
	});

	it("never lets a credit balance go negative, even under concurrent usage", async () => {
		const userId = await createUser(db);
		const { id: subscriptionId } = await createSubscription(userId);
		await db.insert(creditLedger).values({
			creditType: "printing_pages",
			delta: 10,
			reason: "grant",
			subscriptionId,
		});
		const results = await Promise.all(
			Array.from({ length: 4 }, () =>
				pgError(
					db.insert(creditLedger).values({
						creditType: "printing_pages",
						delta: -4,
						reason: "usage",
						subscriptionId,
					})
				)
			)
		);
		expect(results.filter((result) => result === null)).toHaveLength(2);
		const [balances] = await db
			.select({ balance: sql<number>`sum(${creditLedger.delta})::int` })
			.from(creditLedger)
			.where(eq(creditLedger.subscriptionId, subscriptionId));
		expect(balances?.balance).toBe(2);
	});

	it("keeps the credit ledger append-only", async () => {
		expect(
			await pgError(db.update(creditLedger).set({ note: "edited" }))
		).toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
		expect(await pgError(db.delete(creditLedger))).toMatchObject({
			code: INSUFFICIENT_PRIVILEGE,
		});
	});
});

describe("access control data", () => {
	const issueToken = async (userId: string, ttlSeconds: number) => {
		const token = randomBytes(32).toString("base64url");
		const tokenHash = createHash("sha256").update(token).digest("hex");
		const issuedAt = new Date(Date.now() - 1000);
		await db.insert(qrTokens).values({
			expiresAt: new Date(issuedAt.getTime() + ttlSeconds * 1000),
			issuedAt,
			tokenHash,
			userId,
		});
		return tokenHash;
	};

	const redeem = (tokenHash: string) =>
		db
			.update(qrTokens)
			.set({ redeemedAt: new Date() })
			.where(
				and(
					eq(qrTokens.tokenHash, tokenHash),
					isNull(qrTokens.redeemedAt),
					gt(qrTokens.expiresAt, new Date())
				)
			)
			.returning({ id: qrTokens.id });

	it("redeems a QR token exactly once under concurrent scans", async () => {
		const userId = await createUser(db);
		const tokenHash = await issueToken(userId, 30);
		const results = await Promise.all(
			Array.from({ length: 5 }, () => redeem(tokenHash))
		);
		expect(results.flat()).toHaveLength(1);
	});

	it("refuses an expired QR token", async () => {
		const userId = await createUser(db);
		const tokenHash = await issueToken(userId, 0.5);
		await new Promise((resolve) => setTimeout(resolve, 600));
		expect(await redeem(tokenHash)).toHaveLength(0);
	});

	it("allows only one open visit per person", async () => {
		const userId = await createUser(db);
		await db.insert(visits).values({ checkInMethod: "qr", userId });
		expect(
			await pgError(
				db.insert(visits).values({ checkInMethod: "manual", userId })
			)
		).toEqual({
			code: UNIQUE_VIOLATION,
			constraint: "visits_one_open_per_user_idx",
		});
	});
});

describe("user constraints", () => {
	it("rejects unknown roles and duplicate phone numbers", async () => {
		const userId = await createUser(db);
		expect(
			await pgError(
				db.update(user).set({ role: "superuser" }).where(eq(user.id, userId))
			)
		).toMatchObject({ code: CHECK_VIOLATION });
		const [existing] = await db
			.select({ phone: user.phone })
			.from(user)
			.where(eq(user.id, userId));
		expect(
			await pgError(
				db.insert(user).values({
					email: "duplicate-phone@example.test",
					id: "duplicate-phone",
					name: "Duplicate",
					phone: (existing as { phone: string }).phone,
				})
			)
		).toMatchObject({ code: UNIQUE_VIOLATION });
	});
});
