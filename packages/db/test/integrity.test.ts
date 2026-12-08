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
	createGuest,
	createSpace,
	createSpaceType,
	createSubscriberDevice,
	createUser,
	pgError,
	resetTestDatabase,
} from "../src/testing";

const UNIQUE_VIOLATION = "23505";
const FOREIGN_KEY_VIOLATION = "23503";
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

	it("measures capacity by peak concurrency, not by any overlap", async () => {
		const spaceId = await createSpace(db, 2);
		const users = await Promise.all([
			createUser(db),
			createUser(db),
			createUser(db),
			createUser(db),
		]);
		const at = (hour: string) => new Date(`2030-02-02T${hour}:00Z`);
		await db.insert(bookings).values([
			{
				endsAt: at("10:00"),
				spaceId,
				startsAt: at("09:00"),
				userId: users[0] as string,
			},
			{
				endsAt: at("11:00"),
				spaceId,
				startsAt: at("10:00"),
				userId: users[1] as string,
			},
		]);
		// Peak is 1 at any instant of 09:00–11:00, so a second seat is free.
		expect(
			await pgError(
				db.insert(bookings).values({
					endsAt: at("11:00"),
					spaceId,
					startsAt: at("09:00"),
					userId: users[2] as string,
				})
			)
		).toBeNull();
		// Now 2 are running at 09:30, so a third is refused.
		expect(
			await pgError(
				db.insert(bookings).values({
					endsAt: at("09:45"),
					spaceId,
					startsAt: at("09:15"),
					userId: users[3] as string,
				})
			)
		).toEqual({ code: EXCLUSION_VIOLATION, constraint: "bookings_capacity" });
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
	it("stops one person holding two overlapping bookings of the same space type", async () => {
		const typeId = await createSpaceType(db);
		const [spaceA, spaceB] = await Promise.all([
			createSpace(db, 5, true, typeId),
			createSpace(db, 5, true, typeId),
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

	it("lets a person hold a desk and a meeting room at the same time", async () => {
		const [desk, room] = await Promise.all([
			createSpace(db, 5),
			createSpace(db, 5),
		]);
		const userId = await createUser(db);
		await db.insert(bookings).values({ ...day(6), spaceId: desk, userId });
		expect(
			await pgError(
				db.insert(bookings).values({ ...day(6), spaceId: room, userId })
			)
		).toBeNull();
	});

	it("copies the space type onto the booking", async () => {
		const typeId = await createSpaceType(db);
		const spaceId = await createSpace(db, 5, true, typeId);
		const userId = await createUser(db);
		const [booking] = await db
			.insert(bookings)
			.values({ ...day(9), spaceId, userId })
			.returning({ spaceTypeId: bookings.spaceTypeId });
		expect(booking?.spaceTypeId).toBe(typeId);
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

	const subscriptionValues = (
		userId: string,
		planId: string,
		period: { endsAt: Date; startsAt: Date }
	) => ({
		...period,
		planId,
		planSnapshot: {} as never,
		priceDirham: 0,
		status: "active" as const,
		userId,
	});

	it("refuses overlapping live subscriptions for one person", async () => {
		const userId = await createUser(db);
		const { planId } = await createSubscription(userId);
		expect(
			await pgError(
				db
					.insert(subscriptions)
					.values(subscriptionValues(userId, planId, day(7)))
			)
		).toEqual({
			code: EXCLUSION_VIOLATION,
			constraint: "subscriptions_no_overlap",
		});
	});

	it("allows a renewal for the period right after the current one", async () => {
		const userId = await createUser(db);
		const { id, planId } = await createSubscription(userId);
		expect(
			await pgError(
				db.insert(subscriptions).values({
					...subscriptionValues(userId, planId, day(8)),
					renewedFromId: id,
				})
			)
		).toBeNull();
	});

	it("refuses a booking paid by someone else's subscription", async () => {
		const [owner, other] = await Promise.all([createUser(db), createUser(db)]);
		const { id: subscriptionId } = await createSubscription(owner);
		const spaceId = await createSpace(db, 5);
		expect(
			await pgError(
				db.insert(bookings).values({
					...day(7),
					spaceId,
					subscriptionId,
					userId: other,
				})
			)
		).toEqual({
			code: FOREIGN_KEY_VIOLATION,
			constraint: "bookings_subscription_user_fkey",
		});
	});

	it("charges a booking at most once and only to its own subscription", async () => {
		const [owner, other] = await Promise.all([createUser(db), createUser(db)]);
		const { id: subscriptionId } = await createSubscription(owner);
		const { id: otherSubscriptionId } = await createSubscription(other);
		const spaceId = await createSpace(db, 5);
		const [booking] = await db
			.insert(bookings)
			.values({ ...day(7), spaceId, subscriptionId, userId: owner })
			.returning({ id: bookings.id });
		const bookingId = (booking as { id: string }).id;
		await db.insert(creditLedger).values([
			{
				creditType: "meeting_minutes",
				delta: 120,
				reason: "grant",
				subscriptionId,
			},
			{
				creditType: "meeting_minutes",
				delta: 120,
				reason: "grant",
				subscriptionId: otherSubscriptionId,
			},
		]);
		const usage = {
			bookingId,
			creditType: "meeting_minutes" as const,
			delta: -60,
			reason: "usage" as const,
			subscriptionId,
		};
		expect(await pgError(db.insert(creditLedger).values(usage))).toBeNull();
		expect(await pgError(db.insert(creditLedger).values(usage))).toEqual({
			code: UNIQUE_VIOLATION,
			constraint: "credit_ledger_booking_once_idx",
		});
		expect(
			await pgError(
				db.insert(creditLedger).values({
					...usage,
					reason: "adjustment",
					subscriptionId: otherSubscriptionId,
				})
			)
		).toEqual({
			code: FOREIGN_KEY_VIOLATION,
			constraint: "credit_ledger_booking_subscription_fkey",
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
		const subscriberDeviceId = await createSubscriberDevice(db, userId);
		const token = randomBytes(32).toString("base64url");
		const tokenHash = createHash("sha256").update(token).digest("hex");
		const issuedAt = new Date(Date.now() - 1000);
		await db.insert(qrTokens).values({
			expiresAt: new Date(issuedAt.getTime() + ttlSeconds * 1000),
			issuedAt,
			subscriberDeviceId,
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

	it("links a visit only to the visitor's own booking", async () => {
		const [owner, other] = await Promise.all([createUser(db), createUser(db)]);
		const spaceId = await createSpace(db, 5);
		const [booking] = await db
			.insert(bookings)
			.values({ ...day(20), spaceId, userId: owner })
			.returning({ id: bookings.id });
		expect(
			await pgError(
				db.insert(visits).values({
					bookingId: (booking as { id: string }).id,
					checkInMethod: "manual",
					userId: other,
				})
			)
		).toEqual({
			code: FOREIGN_KEY_VIOLATION,
			constraint: "visits_booking_user_fkey",
		});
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

	it("accepts only Libyan mobiles in canonical form (+2189[1-5]XXXXXXX)", async () => {
		const userId = await createUser(db);
		for (const phone of [
			"0912345678",
			"+218212345678",
			"+218962345678",
			"+21891234567",
		]) {
			expect(
				// biome-ignore lint/performance/noAwaitInLoops: one update at a time on the same row.
				await pgError(db.update(user).set({ phone }).where(eq(user.id, userId)))
			).toMatchObject({
				code: CHECK_VIOLATION,
				constraint: "user_phone_libyan_mobile_check",
			});
		}
		expect(await pgError(createGuest(db, "+447700900123"))).toMatchObject({
			code: CHECK_VIOLATION,
			constraint: "guests_phone_libyan_mobile_check",
		});
		await expect(createGuest(db)).resolves.toBeTypeOf("string");
	});
});
