import { createHash, randomBytes } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { Database } from "../src/index";
import {
	accessEvents,
	qrTokens,
	subscriberDevices,
	visits,
} from "../src/schema/access";
import { creditLedger, payments, subscriptions } from "../src/schema/billing";
import { bookings } from "../src/schema/bookings";
import { planCredits, plans, spaces } from "../src/schema/catalog";
import { guests } from "../src/schema/guests";
import { accessPoints, locations } from "../src/schema/locations";
import { systemSettings } from "../src/schema/system";
import {
	createGuest,
	createSpace,
	createSpaceType,
	createSubscriberDevice,
	createUser,
	pgError,
	resetTestDatabase,
} from "../src/testing";

const CHECK_VIOLATION = "23514";
const UNIQUE_VIOLATION = "23505";
const EXCLUSION_VIOLATION = "23P01";
const FOREIGN_KEY_VIOLATION = "23503";
const APPEND_ONLY = "42501";

let db: Database;

beforeAll(async () => {
	db = await resetTestDatabase("workspace360_hardening_test");
});

afterAll(async () => {
	await db?.$client.end();
});

/** 2031-03-<day> at the given UTC hour:minute. */
const at = (day: number, time: string) =>
	new Date(`2031-03-${String(day).padStart(2, "0")}T${time}:00Z`);

const book = (spaceId: string, userId: string, from: Date, to: Date) =>
	db.insert(bookings).values({ endsAt: to, spaceId, startsAt: from, userId });

const activeCount = async (spaceId: string) => {
	const [row] = await db
		.select({ n: sql<number>`count(*)::int` })
		.from(bookings)
		.where(
			and(
				eq(bookings.spaceId, spaceId),
				inArray(bookings.status, ["confirmed", "checked_in"])
			)
		);
	return row?.n ?? 0;
};

const users = (count: number) =>
	Promise.all(Array.from({ length: count }, () => createUser(db)));

async function createActiveSubscription(userId: string) {
	const [plan] = await db
		.insert(plans)
		.values({
			billingUnit: "month",
			code: `plan-${userId}`,
			durationDays: 30,
			nameAr: "خطة",
			nameEn: "Plan",
			priceDirham: 750_000,
		})
		.returning({ id: plans.id });
	const planId = (plan as { id: string }).id;
	const [subscription] = await db
		.insert(subscriptions)
		.values({
			endsAt: at(31, "00:00"),
			planId,
			planSnapshot: {} as never,
			priceDirham: 750_000,
			startsAt: at(1, "00:00"),
			status: "active",
			userId,
		})
		.returning({ id: subscriptions.id });
	return { planId, subscriptionId: (subscription as { id: string }).id };
}

describe("booking capacity over the whole interval", () => {
	it("lets exactly 3 of 10 simultaneous requests take a 3-seat space", async () => {
		const spaceId = await createSpace(db, 3);
		const people = await users(10);
		const results = await Promise.all(
			people.map((userId) =>
				pgError(book(spaceId, userId, at(2, "09:00"), at(2, "10:00")))
			)
		);
		expect(results.filter((r) => r === null)).toHaveLength(3);
		expect(
			results.filter((r) => r?.constraint === "bookings_capacity")
		).toHaveLength(7);
		expect(await activeCount(spaceId)).toBe(3);
	});

	it("refuses partial overlaps at either end and contained or containing periods", async () => {
		const spaceId = await createSpace(db, 1);
		const [owner, ...others] = await users(5);
		await book(spaceId, owner as string, at(3, "10:00"), at(3, "12:00"));
		const cases: [string, string][] = [
			["09:00", "11:00"],
			["11:00", "13:00"],
			["10:30", "11:30"],
			["09:00", "13:00"],
		];
		const results = await Promise.all(
			cases.map(([from, to], i) =>
				pgError(book(spaceId, others[i] as string, at(3, from), at(3, to)))
			)
		);
		for (const result of results) {
			expect(result).toEqual({
				code: EXCLUSION_VIOLATION,
				constraint: "bookings_capacity",
			});
		}
	});

	it("allows adjacent reservations on both sides", async () => {
		const spaceId = await createSpace(db, 1);
		const [a, b, c] = await users(3);
		await book(spaceId, a as string, at(4, "10:00"), at(4, "12:00"));
		expect(
			await pgError(book(spaceId, b as string, at(4, "09:00"), at(4, "10:00")))
		).toBeNull();
		expect(
			await pgError(book(spaceId, c as string, at(4, "12:00"), at(4, "13:00")))
		).toBeNull();
	});

	it("counts peak occupancy, not every overlapping booking", async () => {
		const spaceId = await createSpace(db, 2);
		const [a, b, c, d] = await users(4);
		await book(spaceId, a as string, at(5, "09:00"), at(5, "10:00"));
		await book(spaceId, b as string, at(5, "11:00"), at(5, "12:00"));
		// Never more than one running inside 09–12, so a second seat is free throughout.
		expect(
			await pgError(book(spaceId, c as string, at(5, "09:00"), at(5, "12:00")))
		).toBeNull();
		// Now 2 run at 09:00 and at 11:00.
		expect(
			await pgError(book(spaceId, d as string, at(5, "08:30"), at(5, "09:30")))
		).toMatchObject({ constraint: "bookings_capacity" });
	});

	it("never exceeds capacity when cancellation and booking race", async () => {
		const spaceId = await createSpace(db, 1);
		const rounds = await Promise.all(
			Array.from({ length: 5 }, async (_, round) => {
				const [a, b] = await users(2);
				const from = at(6, `${String(8 + round * 2).padStart(2, "0")}:00`);
				const to = new Date(from.getTime() + 60 * 60 * 1000);
				const [existing] = await book(spaceId, a as string, from, to).returning(
					{
						id: bookings.id,
					}
				);
				const [, attempt] = await Promise.all([
					db
						.update(bookings)
						.set({ cancelledAt: new Date(), status: "cancelled" })
						.where(eq(bookings.id, (existing as { id: string }).id)),
					pgError(book(spaceId, b as string, from, to)),
				]);
				return attempt;
			})
		);
		for (const attempt of rounds) {
			expect([null, "bookings_capacity"]).toContain(
				attempt?.constraint ?? null
			);
		}
		expect(await activeCount(spaceId)).toBeLessThanOrEqual(5);
		const [peak] = await db
			.execute<{ peak: number }>(
				sql`select space_peak_occupancy(${spaceId}, ${at(6, "00:00")}, ${at(7, "00:00")}) as peak`
			)
			.then((r) => r.rows);
		expect(peak?.peak).toBeLessThanOrEqual(1);
	});

	it("lets only one of two concurrent reschedules into the last seat", async () => {
		const spaceId = await createSpace(db, 1);
		const [a, b] = await users(2);
		const [first] = await book(
			spaceId,
			a as string,
			at(8, "08:00"),
			at(8, "09:00")
		).returning({ id: bookings.id });
		const [second] = await book(
			spaceId,
			b as string,
			at(8, "11:00"),
			at(8, "12:00")
		).returning({ id: bookings.id });
		const reschedule = (bookingId: string, userId: string) =>
			pgError(
				db.transaction(async (tx) => {
					await tx
						.update(bookings)
						.set({
							cancelledAt: new Date(),
							cancelReason: "rescheduled",
							status: "cancelled",
						})
						.where(eq(bookings.id, bookingId));
					await tx.insert(bookings).values({
						endsAt: at(8, "10:00"),
						rescheduledFromId: bookingId,
						spaceId,
						startsAt: at(8, "09:00"),
						userId,
					});
				})
			);
		const results = await Promise.all([
			reschedule((first as { id: string }).id, a as string),
			reschedule((second as { id: string }).id, b as string),
		]);
		expect(results.filter((r) => r === null)).toHaveLength(1);
		// The loser's transaction rolled back: their original booking is still confirmed.
		expect(await activeCount(spaceId)).toBe(2);
	});

	it("serializes a capacity reduction with a concurrent booking", async () => {
		const spaceId = await createSpace(db, 2);
		const [a, b] = await users(2);
		await book(spaceId, a as string, at(9, "10:00"), at(9, "11:00"));
		const [reduce, booking] = await Promise.all([
			pgError(
				db.update(spaces).set({ capacity: 1 }).where(eq(spaces.id, spaceId))
			),
			pgError(book(spaceId, b as string, at(9, "10:00"), at(9, "11:00"))),
		]);
		expect([reduce, booking].filter((r) => r === null)).toHaveLength(1);
		const [space] = await db
			.select({ capacity: spaces.capacity })
			.from(spaces)
			.where(eq(spaces.id, spaceId));
		expect(await activeCount(spaceId)).toBeLessThanOrEqual(
			(space as { capacity: number }).capacity
		);
	});

	it("refuses capacity reductions and deactivation under future bookings", async () => {
		const spaceId = await createSpace(db, 3);
		const people = await users(2);
		await Promise.all(
			people.map((userId) =>
				book(spaceId, userId, at(10, "10:00"), at(10, "11:00"))
			)
		);
		expect(
			await pgError(
				db.update(spaces).set({ capacity: 1 }).where(eq(spaces.id, spaceId))
			)
		).toEqual({
			code: CHECK_VIOLATION,
			constraint: "spaces_capacity_below_bookings",
		});
		expect(
			await pgError(
				db.update(spaces).set({ isActive: false }).where(eq(spaces.id, spaceId))
			)
		).toEqual({
			code: CHECK_VIOLATION,
			constraint: "spaces_has_active_bookings",
		});
		expect(
			await pgError(
				db.update(spaces).set({ capacity: 2 }).where(eq(spaces.id, spaceId))
			)
		).toBeNull();
	});

	it("enforces the booking lifecycle and immutable ownership", async () => {
		const spaceId = await createSpace(db, 5);
		const [a, b] = await users(2);
		const [row] = await book(
			spaceId,
			a as string,
			at(11, "10:00"),
			at(11, "11:00")
		).returning({
			id: bookings.id,
		});
		const { id } = row as { id: string };
		expect(
			await pgError(
				db.update(bookings).set({ userId: b }).where(eq(bookings.id, id))
			)
		).toMatchObject({ constraint: "bookings_immutable_owner" });
		await db
			.update(bookings)
			.set({ cancelledAt: new Date(), status: "cancelled" })
			.where(eq(bookings.id, id));
		expect(
			await pgError(
				db
					.update(bookings)
					.set({ cancelledAt: null, status: "confirmed" })
					.where(eq(bookings.id, id))
			)
		).toMatchObject({ constraint: "bookings_status_transition" });
	});
});

describe("guests and ownership", () => {
	it("requires exactly one owner per booking and visit", async () => {
		const spaceId = await createSpace(db, 5);
		const [userId] = await users(1);
		const guestId = await createGuest(db);
		const period = {
			endsAt: at(12, "11:00"),
			spaceId,
			startsAt: at(12, "10:00"),
		};
		expect(
			await pgError(db.insert(bookings).values({ ...period, guestId, userId }))
		).toMatchObject({
			code: CHECK_VIOLATION,
			constraint: "bookings_one_owner_check",
		});
		expect(await pgError(db.insert(bookings).values(period))).toMatchObject({
			constraint: "bookings_one_owner_check",
		});
		expect(
			await pgError(
				db.insert(visits).values({ checkInMethod: "manual", guestId, userId })
			)
		).toMatchObject({ constraint: "visits_one_owner_check" });
	});

	it("books, pays and tracks a guest without an account or subscription", async () => {
		const spaceId = await createSpace(db, 5);
		const [staff] = await users(1);
		const guestId = await createGuest(db, "+218910001111");
		const [booking] = await db
			.insert(bookings)
			.values({
				endsAt: at(13, "18:00"),
				guestId,
				source: "reception",
				spaceId,
				startsAt: at(13, "08:00"),
			})
			.returning({ id: bookings.id });
		const bookingId = (booking as { id: string }).id;
		expect(
			await pgError(
				db.insert(payments).values({
					amountDirham: 50_000,
					bookingId,
					method: "cash",
					receivedBy: staff as string,
				})
			)
		).toBeNull();
		expect(
			await pgError(
				db
					.insert(visits)
					.values({ bookingId, checkInMethod: "manual", guestId })
			)
		).toBeNull();
		expect(
			await pgError(
				db.insert(visits).values({ checkInMethod: "manual", guestId })
			)
		).toMatchObject({
			code: UNIQUE_VIOLATION,
			constraint: "visits_one_open_per_guest_idx",
		});
	});

	it("refuses guest bookings paid by a subscription, and payments with two targets", async () => {
		const spaceId = await createSpace(db, 5);
		const [userId] = await users(1);
		const { subscriptionId } = await createActiveSubscription(userId as string);
		const guestId = await createGuest(db);
		expect(
			await pgError(
				db.insert(bookings).values({
					endsAt: at(14, "11:00"),
					guestId,
					spaceId,
					startsAt: at(14, "10:00"),
					subscriptionId,
				})
			)
		).toMatchObject({ constraint: "bookings_guest_no_subscription_check" });
		const [booking] = await db
			.insert(bookings)
			.values({
				endsAt: at(14, "11:00"),
				guestId,
				spaceId,
				startsAt: at(14, "10:00"),
			})
			.returning({ id: bookings.id });
		expect(
			await pgError(
				db.insert(payments).values({
					amountDirham: 1000,
					bookingId: (booking as { id: string }).id,
					method: "cash",
					receivedBy: userId as string,
					subscriptionId,
				})
			)
		).toMatchObject({ constraint: "payments_one_target_check" });
	});

	it("stops a guest holding two overlapping bookings of the same type", async () => {
		const typeId = await createSpaceType(db);
		const [a, b] = await Promise.all([
			createSpace(db, 5, true, typeId),
			createSpace(db, 5, true, typeId),
		]);
		const guestId = await createGuest(db);
		const period = { endsAt: at(15, "11:00"), startsAt: at(15, "10:00") };
		await db.insert(bookings).values({ ...period, guestId, spaceId: a });
		expect(
			await pgError(
				db.insert(bookings).values({ ...period, guestId, spaceId: b })
			)
		).toEqual({
			code: EXCLUSION_VIOLATION,
			constraint: "bookings_no_guest_overlap",
		});
	});

	it("keeps one live guest record per phone and allows merging duplicates", async () => {
		const original = await createGuest(db, "+218920002222");
		expect(await pgError(createGuest(db, "+218920002222"))).toMatchObject({
			code: UNIQUE_VIOLATION,
		});
		const duplicate = await createGuest(db);
		await db
			.update(guests)
			.set({ mergedIntoId: original })
			.where(eq(guests.id, duplicate));
		expect(
			await pgError(
				db
					.update(guests)
					.set({ mergedIntoId: original })
					.where(eq(guests.id, original))
			)
		).toMatchObject({ constraint: "guests_not_merged_into_self" });
	});
});

describe("subscriber devices and QR credentials", () => {
	const issue = (userId: string, subscriberDeviceId: string, ttlMs = 30_000) =>
		db
			.insert(qrTokens)
			.values({
				expiresAt: new Date(Date.now() + ttlMs),
				subscriberDeviceId,
				tokenHash: createHash("sha256").update(randomBytes(32)).digest("hex"),
				userId,
			})
			.returning({ id: qrTokens.id });
	const redeem = (id: string) =>
		db
			.update(qrTokens)
			.set({ redeemedAt: new Date() })
			.where(eq(qrTokens.id, id));

	it("allows one active device by default and serializes concurrent approvals", async () => {
		const [userId] = await users(1);
		const [first, second] = await Promise.all([
			createSubscriberDevice(db, userId as string, "pending"),
			createSubscriberDevice(db, userId as string, "pending"),
		]);
		const approve = (id: string) =>
			pgError(
				db
					.update(subscriberDevices)
					.set({ approvedAt: new Date(), status: "active" })
					.where(eq(subscriberDevices.id, id))
			);
		const results = await Promise.all([approve(first), approve(second)]);
		expect(results.filter((r) => r === null)).toHaveLength(1);
		expect(results.find((r) => r !== null)).toMatchObject({
			constraint: "subscriber_devices_limit",
		});
	});

	it("follows the configured device limit", async () => {
		const [userId] = await users(1);
		await db
			.insert(systemSettings)
			.values({ key: "access.maxSubscriberDevices", value: 2 })
			.onConflictDoUpdate({ set: { value: 2 }, target: systemSettings.key });
		await createSubscriberDevice(db, userId as string);
		expect(
			await pgError(createSubscriberDevice(db, userId as string))
		).toBeNull();
		expect(
			await pgError(createSubscriberDevice(db, userId as string))
		).toMatchObject({
			constraint: "subscriber_devices_limit",
		});
		await db
			.delete(systemSettings)
			.where(eq(systemSettings.key, "access.maxSubscriberDevices"));
	});

	it("replaces a device: revoke the old one, then approve the new one", async () => {
		const [userId] = await users(1);
		const old = await createSubscriberDevice(db, userId as string);
		const replacement = await createSubscriberDevice(
			db,
			userId as string,
			"pending"
		);
		await db.transaction(async (tx) => {
			await tx
				.update(subscriberDevices)
				.set({
					revokedAt: new Date(),
					revokeReason: "lost phone",
					status: "revoked",
				})
				.where(eq(subscriberDevices.id, old));
			await tx
				.update(subscriberDevices)
				.set({ approvedAt: new Date(), replacesId: old, status: "active" })
				.where(eq(subscriberDevices.id, replacement));
		});
		expect(
			await pgError(
				db
					.update(subscriberDevices)
					.set({ revokedAt: null, status: "active" })
					.where(eq(subscriberDevices.id, old))
			)
		).toMatchObject({ constraint: "subscriber_devices_revoked_final" });
	});

	it("rejects QR credentials of a revoked device immediately", async () => {
		const [userId] = await users(1);
		const deviceId = await createSubscriberDevice(db, userId as string);
		const [token] = await issue(userId as string, deviceId);
		await db
			.update(subscriberDevices)
			.set({ revokedAt: new Date(), status: "revoked" })
			.where(eq(subscriberDevices.id, deviceId));
		expect(await pgError(redeem((token as { id: string }).id))).toMatchObject({
			constraint: "qr_tokens_device_inactive",
		});
		expect(await pgError(issue(userId as string, deviceId))).toMatchObject({
			constraint: "qr_tokens_device_inactive",
		});
	});

	it("refuses QR tokens for pending or foreign devices, replays and expired tokens", async () => {
		const [owner, other] = await users(2);
		const pending = await createSubscriberDevice(
			db,
			owner as string,
			"pending"
		);
		expect(await pgError(issue(owner as string, pending))).toMatchObject({
			constraint: "qr_tokens_device_inactive",
		});
		const othersDevice = await createSubscriberDevice(db, other as string);
		expect(await pgError(issue(owner as string, othersDevice))).toMatchObject({
			code: FOREIGN_KEY_VIOLATION,
		});
		const [token] = await issue(other as string, othersDevice);
		const { id } = token as { id: string };
		expect(await pgError(redeem(id))).toBeNull();
		expect(await pgError(redeem(id))).toMatchObject({
			constraint: "qr_tokens_replay",
		});
		const [short] = await issue(other as string, othersDevice, 300);
		await new Promise((resolve) => setTimeout(resolve, 400));
		expect(await pgError(redeem((short as { id: string }).id))).toMatchObject({
			constraint: "qr_tokens_expired",
		});
	});
});

describe("access events", () => {
	const accessPoint = async () => {
		const [site] = await db
			.insert(locations)
			.values({
				code: `site-${randomBytes(4).toString("hex")}`,
				kind: "site",
				nameAr: "الموقع",
				nameEn: "Site",
			})
			.returning({ id: locations.id });
		const [zone] = await db
			.insert(locations)
			.values({
				code: `zone-${randomBytes(4).toString("hex")}`,
				kind: "zone",
				nameAr: "المنطقة",
				nameEn: "Zone",
				parentId: (site as { id: string }).id,
			})
			.returning({ id: locations.id });
		const [point] = await db
			.insert(accessPoints)
			.values({
				code: `gate-${randomBytes(4).toString("hex")}`,
				kind: "simulator",
				locationId: (zone as { id: string }).id,
				mode: "entry",
				nameAr: "بوابة",
				nameEn: "Gate",
			})
			.returning({ id: accessPoints.id });
		return (point as { id: string }).id;
	};

	it("requires a site at the root and a parent below it", async () => {
		expect(
			await pgError(
				db.insert(locations).values({
					code: "orphan-zone",
					kind: "zone",
					nameAr: "م",
					nameEn: "Z",
				})
			)
		).toMatchObject({ constraint: "locations_parent_check" });
	});

	it("records explicit directions, keeps events append-only, confirms the door once", async () => {
		const accessPointId = await accessPoint();
		const [userId] = await users(1);
		expect(
			await pgError(
				db.insert(accessEvents).values({
					accessPointId,
					direction: "entry",
					method: "qr",
					result: "granted",
				})
			)
		).toMatchObject({ constraint: "access_events_owner_check" });
		expect(
			await pgError(
				db.insert(accessEvents).values({
					accessPointId,
					direction: "entry",
					method: "qr",
					result: "denied",
				})
			)
		).toMatchObject({ constraint: "access_events_reason_check" });
		const [event] = await db
			.insert(accessEvents)
			.values({
				accessPointId,
				direction: "exit",
				method: "manual",
				result: "granted",
				userId,
			})
			.returning({ id: accessEvents.id });
		const { id } = event as { id: number };
		expect(
			await pgError(
				db
					.update(accessEvents)
					.set({ direction: "entry" })
					.where(eq(accessEvents.id, id))
			)
		).toMatchObject({ code: APPEND_ONLY });
		expect(
			await pgError(
				db
					.update(accessEvents)
					.set({ doorConfirmedAt: new Date() })
					.where(eq(accessEvents.id, id))
			)
		).toBeNull();
		expect(
			await pgError(
				db
					.update(accessEvents)
					.set({ doorConfirmedAt: new Date() })
					.where(eq(accessEvents.id, id))
			)
		).toMatchObject({ code: APPEND_ONLY });
		expect(
			await pgError(db.delete(accessEvents).where(eq(accessEvents.id, id)))
		).toMatchObject({
			code: APPEND_ONLY,
		});
	});

	it("grants at most one event per QR token and keeps visit history immutable", async () => {
		const accessPointId = await accessPoint();
		const [userId] = await users(1);
		const deviceId = await createSubscriberDevice(db, userId as string);
		const [token] = await db
			.insert(qrTokens)
			.values({
				expiresAt: new Date(Date.now() + 30_000),
				subscriberDeviceId: deviceId,
				tokenHash: randomBytes(16).toString("hex"),
				userId: userId as string,
			})
			.returning({ id: qrTokens.id });
		const granted = {
			accessPointId,
			direction: "entry" as const,
			method: "qr" as const,
			qrTokenId: (token as { id: string }).id,
			result: "granted" as const,
			userId,
		};
		await db.insert(accessEvents).values(granted);
		expect(
			await pgError(db.insert(accessEvents).values(granted))
		).toMatchObject({
			code: UNIQUE_VIOLATION,
		});
		const [visit] = await db
			.insert(visits)
			.values({ checkInMethod: "qr", userId })
			.returning({ id: visits.id });
		const visitId = (visit as { id: string }).id;
		await db
			.update(visits)
			.set({ checkedOutAt: new Date(), checkOutMethod: "manual" })
			.where(eq(visits.id, visitId));
		expect(
			await pgError(
				db
					.update(visits)
					.set({ checkedOutAt: new Date() })
					.where(eq(visits.id, visitId))
			)
		).toMatchObject({ constraint: "visits_immutable" });
	});
});

describe("credits, restoration and renewal", () => {
	async function chargedBooking(minutes: number) {
		const [userId] = await users(1);
		const { planId, subscriptionId } = await createActiveSubscription(
			userId as string
		);
		const spaceId = await createSpace(db, 5);
		const [booking] = await db
			.insert(bookings)
			.values({
				endsAt: at(16, "11:00"),
				spaceId,
				startsAt: at(16, "10:00"),
				subscriptionId,
				userId,
			})
			.returning({ id: bookings.id });
		const bookingId = (booking as { id: string }).id;
		await db.insert(creditLedger).values({
			creditType: "meeting_minutes",
			delta: 300,
			idempotencyKey: `grant:${subscriptionId}:meeting_minutes`,
			reason: "grant",
			subscriptionId,
		});
		await db.insert(creditLedger).values({
			bookingId,
			creditType: "meeting_minutes",
			delta: -minutes,
			reason: "usage",
			subscriptionId,
		});
		return { bookingId, planId, subscriptionId, userId: userId as string };
	}
	const restore = (
		subscriptionId: string,
		bookingId: string | null,
		delta: number
	) =>
		db.insert(creditLedger).values({
			bookingId,
			creditType: "meeting_minutes",
			delta,
			reason: "reversal",
			subscriptionId,
		});

	it("restores at most what the booking consumed, exactly once, even concurrently", async () => {
		const { bookingId, subscriptionId } = await chargedBooking(60);
		expect(await pgError(restore(subscriptionId, bookingId, 61))).toMatchObject(
			{
				constraint: "credit_ledger_reversal_bound",
			}
		);
		expect(await pgError(restore(subscriptionId, null, 10))).toMatchObject({
			constraint: "credit_ledger_reversal_bound",
		});
		const results = await Promise.all(
			Array.from({ length: 3 }, () =>
				pgError(restore(subscriptionId, bookingId, 60))
			)
		);
		expect(results.filter((r) => r === null)).toHaveLength(1);
		expect(results.filter((r) => r?.code === UNIQUE_VIOLATION)).toHaveLength(2);
	});

	it("cancels a booking and restores its credit atomically", async () => {
		const { bookingId, subscriptionId } = await chargedBooking(60);
		await expect(
			db.transaction(async (tx) => {
				await tx
					.update(bookings)
					.set({ cancelledAt: new Date(), status: "cancelled" })
					.where(eq(bookings.id, bookingId));
				await tx.insert(creditLedger).values({
					bookingId,
					creditType: "meeting_minutes",
					delta: 999,
					reason: "reversal",
					subscriptionId,
				});
			})
		).rejects.toThrow();
		const [booking] = await db
			.select({ status: bookings.status })
			.from(bookings)
			.where(eq(bookings.id, bookingId));
		expect(booking?.status).toBe("confirmed");
	});

	it("does not restore credits onto an expired subscription", async () => {
		const { bookingId, subscriptionId } = await chargedBooking(30);
		await db
			.update(subscriptions)
			.set({ status: "expired" })
			.where(eq(subscriptions.id, subscriptionId));
		expect(await pgError(restore(subscriptionId, bookingId, 30))).toMatchObject(
			{
				constraint: "credit_ledger_reversal_bound",
			}
		);
		expect(
			await pgError(
				db
					.update(subscriptions)
					.set({ status: "active" })
					.where(eq(subscriptions.id, subscriptionId))
			)
		).toMatchObject({ constraint: "subscriptions_status_transition" });
	});

	it("rejects wrong signs and duplicate grants", async () => {
		const { subscriptionId } = await chargedBooking(10);
		expect(
			await pgError(
				db.insert(creditLedger).values({
					creditType: "printing_pages",
					delta: 5,
					reason: "usage",
					subscriptionId,
				})
			)
		).toMatchObject({ constraint: "credit_ledger_reason_sign" });
		expect(
			await pgError(
				db.insert(creditLedger).values({
					creditType: "meeting_minutes",
					delta: 300,
					idempotencyKey: `grant:${subscriptionId}:meeting_minutes`,
					reason: "grant",
					subscriptionId,
				})
			)
		).toMatchObject({ code: UNIQUE_VIOLATION });
	});

	it("renews once under concurrent requests and keeps terms immutable", async () => {
		const { planId, subscriptionId, userId } = await chargedBooking(10);
		const next = () =>
			pgError(
				db.insert(subscriptions).values({
					endsAt: new Date("2031-04-30T00:00:00Z"),
					planId,
					planSnapshot: {} as never,
					priceDirham: 750_000,
					renewedFromId: subscriptionId,
					startsAt: new Date("2031-03-31T00:00:00Z"),
					status: "pending_payment",
					userId,
				})
			);
		const results = await Promise.all([next(), next(), next()]);
		expect(results.filter((r) => r === null)).toHaveLength(1);
		expect(
			await pgError(
				db
					.update(subscriptions)
					.set({ priceDirham: 1 })
					.where(eq(subscriptions.id, subscriptionId))
			)
		).toMatchObject({ constraint: "subscriptions_immutable_terms" });
	});

	it("validates rollover policy settings", async () => {
		const { planId } = await chargedBooking(5);
		expect(
			await pgError(
				db.insert(planCredits).values({
					amount: 60,
					creditType: "printing_pages",
					planId,
					rollover: "limited",
				})
			)
		).toMatchObject({ constraint: "plan_credits_rollover_check" });
		expect(
			await pgError(
				db.insert(planCredits).values({
					amount: 60,
					creditType: "printing_pages",
					planId,
					rollover: "limited",
					rolloverMax: 30,
					rolloverValidDays: 30,
				})
			)
		).toBeNull();
	});
});
