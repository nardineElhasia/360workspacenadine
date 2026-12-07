/** Phase 6 database guarantees: charges, adjustments, corrections, sessions, offline queue. */
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { Database } from "../src/index";
import { devices, visits } from "../src/schema/access";
import {
	attendanceCorrections,
	offlineOperations,
} from "../src/schema/attendance";
import {
	chargeAdjustments,
	charges,
	guestRates,
	payments,
	staffDiscountLimits,
} from "../src/schema/billing";
import { bookings, type OvertimeTerms } from "../src/schema/bookings";
import { guests } from "../src/schema/guests";
import { overtimePolicies, overtimeSessions } from "../src/schema/overtime";
import {
	createGuest,
	createSpace,
	createUser,
	pgError,
	resetTestDatabase,
} from "../src/testing";

const TEST_DATABASE = "workspace360_overtime_test";
const CHECK_VIOLATION = "23514";
const UNIQUE_VIOLATION = "23505";
const MINUTE = 60_000;

const terms: OvertimeTerms = {
	autoChargeCapDirham: null,
	graceMinutes: 0,
	maxExtensionMinutes: null,
	noticeMinutes: 15,
	policyId: randomUUID(),
	rateDirhamPerHour: 12_000,
	rounding: "half_up",
	unitMinutes: 1,
};

let db: Database;
let staffId: string;

beforeAll(async () => {
	db = await resetTestDatabase(TEST_DATABASE);
	staffId = await createUser(db, "receptionist");
});

afterAll(async () => {
	await db?.$client.end();
});

async function charge(amountDirham: number, requiresReview = false) {
	const userId = await createUser(db);
	const [row] = await db
		.insert(charges)
		.values({
			amountDirham,
			description: "test",
			kind: "overtime",
			requiresReview,
			userId,
		})
		.returning();
	return row as typeof charges.$inferSelect;
}

const pay = (chargeId: string, amountDirham: number, kind = "payment") =>
	db.insert(payments).values({
		amountDirham,
		chargeId,
		kind: kind as "payment" | "refund",
		method: "cash",
		receivedBy: staffId,
	});

describe("charges", () => {
	it("bounds payments and refunds by the balance and keeps the charge immutable", async () => {
		const row = await charge(5000);
		expect(await pgError(pay(row.id, 3000))).toBeNull();
		expect(await pgError(pay(row.id, 2001))).toMatchObject({
			code: CHECK_VIOLATION,
			constraint: "payments_charge_bound",
		});
		expect(await pgError(pay(row.id, 3001, "refund"))).toMatchObject({
			constraint: "payments_charge_bound",
		});
		expect(
			await pgError(
				db
					.update(charges)
					.set({ amountDirham: 1 })
					.where(eq(charges.id, row.id))
			)
		).toMatchObject({ constraint: "charges_immutable" });
		expect(
			await pgError(db.delete(charges).where(eq(charges.id, row.id)))
		).not.toBeNull();
	});

	it("refuses payments on a charge awaiting review", async () => {
		const row = await charge(3000, true);
		expect(await pgError(pay(row.id, 1000))).toMatchObject({
			constraint: "payments_charge_review",
		});
	});

	it("keeps adjustments append-only, signed and never below what was paid", async () => {
		const row = await charge(5000);
		await pay(row.id, 4000);
		const adjust = (deltaDirham: number, kind = "discount", key?: string) =>
			db.insert(chargeAdjustments).values({
				actorId: staffId,
				chargeId: row.id,
				deltaDirham,
				idempotencyKey: key,
				kind: kind as "discount" | "waiver" | "correction",
				reason: "test",
			});
		expect(await pgError(adjust(500))).toMatchObject({
			constraint: "charge_adjustments_kind_sign_check",
		});
		expect(await pgError(adjust(-1001))).toMatchObject({
			constraint: "charge_adjustments_bound",
		});
		expect(await pgError(adjust(-1000, "waiver", "k1"))).toBeNull();
		expect(await pgError(adjust(1, "correction", "k1"))).toMatchObject({
			code: UNIQUE_VIOLATION,
		});
		expect(
			await pgError(
				db.execute(sql`update charge_adjustments set delta_dirham = -1`)
			)
		).not.toBeNull();
		expect(
			await pgError(db.execute(sql`delete from charge_adjustments`))
		).not.toBeNull();
	});
});

describe("presence and overtime history", () => {
	async function completedBooking() {
		const userId = await createUser(db);
		const startsAt = new Date(Date.now() - 120 * MINUTE);
		const endsAt = new Date(Date.now() - 60 * MINUTE);
		const [booking] = await db
			.insert(bookings)
			.values({
				checkedInAt: startsAt,
				endsAt,
				overtimeTerms: terms,
				spaceId: await createSpace(db, 1),
				startsAt,
				status: "checked_in",
				userId,
			})
			.returning();
		const row = booking as typeof bookings.$inferSelect;
		await db
			.update(bookings)
			.set({ checkedOutAt: new Date(), status: "completed" })
			.where(eq(bookings.id, row.id));
		return row;
	}

	it("changes a recorded presence time only with a correction in the same transaction", async () => {
		const booking = await completedBooking();
		const value = new Date(booking.endsAt.getTime() + 5 * MINUTE);
		expect(
			await pgError(
				db
					.update(bookings)
					.set({ checkedOutAt: value })
					.where(eq(bookings.id, booking.id))
			)
		).toMatchObject({ constraint: "attendance_correction_required" });
		await db.transaction(async (tx) => {
			await tx.insert(attendanceCorrections).values({
				actorId: staffId,
				bookingId: booking.id,
				field: "checked_out_at",
				newValue: value,
				reason: "camera footage",
			});
			await tx
				.update(bookings)
				.set({ checkedOutAt: value })
				.where(eq(bookings.id, booking.id));
		});
		expect(
			await pgError(
				db.insert(attendanceCorrections).values({
					actorId: staffId,
					bookingId: booking.id,
					field: "checked_out_at",
					newValue: value,
					reason: " ",
				})
			)
		).toMatchObject({ constraint: "attendance_corrections_reason_check" });
		expect(
			await pgError(db.execute(sql`delete from attendance_corrections`))
		).not.toBeNull();
	});

	it("keeps overtime terms frozen and one session per booking", async () => {
		const booking = await completedBooking();
		const session = {
			billingStartsAt: booking.endsAt,
			bookingId: booking.id,
			scheduledEndAt: booking.endsAt,
			startedAt: booking.endsAt,
			terms,
			userId: booking.userId,
		};
		const [row] = await db.insert(overtimeSessions).values(session).returning();
		expect(
			await pgError(db.insert(overtimeSessions).values(session))
		).toMatchObject({ code: UNIQUE_VIOLATION });
		expect(
			await pgError(
				db
					.update(overtimeSessions)
					.set({ terms: { ...terms, rateDirhamPerHour: 1 } })
					.where(eq(overtimeSessions.id, row?.id ?? ""))
			)
		).toMatchObject({ constraint: "overtime_sessions_immutable" });
		expect(
			await pgError(
				db
					.update(bookings)
					.set({ overtimeTerms: null })
					.where(eq(bookings.id, booking.id))
			)
		).toMatchObject({ constraint: "bookings_immutable_owner" });
	});

	it("resolves an offline operation once and never edits its recorded facts", async () => {
		const userId = await createUser(db);
		const [device] = await db
			.insert(devices)
			.values({
				apiKeyHash: randomUUID(),
				kind: "reception_scanner",
				name: "d",
			})
			.returning();
		const id = randomUUID();
		await db.insert(offlineOperations).values({
			deviceId: device?.id ?? "",
			id,
			kind: "exit",
			occurredAt: new Date(),
			reviewReason: "no_open_visit",
			staffId,
			status: "review",
			userId,
		});
		const resolve = () =>
			db
				.update(offlineOperations)
				.set({
					resolution: "ok",
					resolvedAt: new Date(),
					resolvedBy: staffId,
					status: "rejected",
				})
				.where(eq(offlineOperations.id, id));
		expect(await pgError(resolve())).toBeNull();
		expect(await pgError(resolve())).toMatchObject({
			constraint: "offline_operations_immutable",
		});
		expect(
			await pgError(
				db.insert(visits).values({
					checkedInAt: new Date(),
					checkInMethod: "manual",
					guestId: null,
					userId: null,
				})
			)
		).not.toBeNull();
	});
});

describe("phase 6 closure guarantees", () => {
	it("keeps guest tariffs as history: one active per scope, retire once, never edit or delete", async () => {
		const rate = (priceDirham: number) =>
			db
				.insert(guestRates)
				.values({ createdBy: staffId, kind: "day_pass", priceDirham })
				.returning();
		const [first] = await rate(1000);
		expect(await pgError(rate(2000))).toMatchObject({ code: UNIQUE_VIOLATION });
		expect(
			await pgError(
				db.insert(guestRates).values({
					createdBy: staffId,
					kind: "room_fee",
					priceDirham: 1,
				})
			)
		).toMatchObject({ code: CHECK_VIOLATION });
		const id = first?.id ?? "";
		expect(
			await pgError(
				db
					.update(guestRates)
					.set({ priceDirham: 1 })
					.where(eq(guestRates.id, id))
			)
		).toMatchObject({ constraint: "guest_rates_immutable" });
		const retire = () =>
			db
				.update(guestRates)
				.set({ retiredAt: new Date() })
				.where(eq(guestRates.id, id));
		expect(await pgError(retire())).toBeNull();
		expect(await pgError(retire())).toMatchObject({
			constraint: "guest_rates_immutable",
		});
		expect(await pgError(rate(2000))).toBeNull();
		expect(
			await pgError(db.delete(guestRates).where(eq(guestRates.id, id)))
		).not.toBeNull();
	});

	it("requires an overtime cap and lets only admins set receptionists' discount limits", async () => {
		expect(
			await pgError(
				db
					.insert(overtimePolicies)
					.values({ name: "uncapped", rateDirhamPerHour: 100 })
			)
		).toMatchObject({ constraint: "overtime_policies_cap_required" });
		const admin = await createUser(db, "admin");
		const subscriber = await createUser(db);
		const limit = (userId: string, updatedBy: string, maxPercent = 10) =>
			db.insert(staffDiscountLimits).values({ maxPercent, updatedBy, userId });
		expect(await pgError(limit(subscriber, admin))).toMatchObject({
			constraint: "staff_discount_limits_grantee",
		});
		expect(await pgError(limit(staffId, staffId))).toMatchObject({
			constraint: "staff_permissions_grantor",
		});
		expect(await pgError(limit(staffId, admin, 101))).toMatchObject({
			code: CHECK_VIOLATION,
		});
		expect(await pgError(limit(staffId, admin))).toBeNull();
	});

	it("sets the closing-time flag once and never re-identifies an anonymized guest", async () => {
		const userId = await createUser(db);
		const [visit] = await db
			.insert(visits)
			.values({ checkedInAt: new Date(), checkInMethod: "manual", userId })
			.returning();
		const flag = () =>
			db
				.update(visits)
				.set({ reviewFlaggedAt: new Date() })
				.where(eq(visits.id, visit?.id ?? ""));
		expect(await pgError(flag())).toBeNull();
		expect(await pgError(flag())).toMatchObject({
			constraint: "visits_immutable",
		});
		const guestId = await createGuest(db, "+218910000999");
		expect(
			await pgError(
				db
					.update(guests)
					.set({ anonymizedAt: new Date() })
					.where(eq(guests.id, guestId))
			)
		).toMatchObject({ constraint: "guests_anonymized_check" });
		await db
			.update(guests)
			.set({
				anonymizedAt: new Date(),
				email: null,
				fullName: "Anonymized guest",
				notes: null,
				phone: null,
			})
			.where(eq(guests.id, guestId));
		expect(
			await pgError(
				db
					.update(guests)
					.set({ phone: "+218910000999" })
					.where(eq(guests.id, guestId))
			)
		).not.toBeNull();
		expect(
			await pgError(
				db
					.update(guests)
					.set({ anonymizedAt: null })
					.where(eq(guests.id, guestId))
			)
		).toMatchObject({ constraint: "guests_anonymized_immutable" });
	});
});
