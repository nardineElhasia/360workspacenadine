import { sql } from "drizzle-orm";
import {
	bigint,
	boolean,
	check,
	foreignKey,
	index,
	integer,
	jsonb,
	pgTable,
	text,
	timestamp,
	unique,
	uniqueIndex,
	uuid,
} from "drizzle-orm/pg-core";

import { user } from "./auth";
import { bookings } from "./bookings";
import { plans } from "./catalog";
import {
	chargeAdjustmentKind,
	chargeKind,
	creditType,
	ledgerReason,
	paymentKind,
	paymentMethod,
	subscriptionStatus,
	timestamps,
} from "./enums";
import { guests } from "./guests";
import { overtimeSessions } from "./overtime";

/** Snapshot of the plan at purchase time, so later plan edits never rewrite history. */
export interface PlanSnapshot {
	billingUnit: "day" | "month";
	code: string;
	credits: {
		amount: number;
		creditType: "meeting_minutes" | "printing_pages";
		renewal: "once" | "monthly";
		/** Absent in snapshots taken before rollover existed: treated as "none". */
		rollover?: "none" | "limited" | "full";
		rolloverMax?: number | null;
		rolloverValidDays?: number | null;
	}[];
	durationDays: number;
	internetMbps: number | null;
	maxActiveBookings: number | null;
	maxAdvanceDays: number | null;
	nameAr: string;
	nameEn: string;
	priceDirham: number;
}

export const subscriptions = pgTable(
	"subscriptions",
	{
		autoRenew: boolean("auto_renew").default(false).notNull(),
		cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
		createdBy: text("created_by").references(() => user.id, {
			onDelete: "set null",
		}),
		endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
		id: uuid("id").primaryKey().defaultRandom(),
		planId: uuid("plan_id")
			.notNull()
			.references(() => plans.id, { onDelete: "restrict" }),
		planSnapshot: jsonb("plan_snapshot").$type<PlanSnapshot>().notNull(),
		priceDirham: integer("price_dirham").notNull(),
		/** The subscription this one renews (one successor per subscription). */
		renewedFromId: uuid("renewed_from_id").unique(),
		startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
		status: subscriptionStatus("status").default("pending_payment").notNull(),
		suspendedAt: timestamp("suspended_at", { withTimezone: true }),
		userId: text("user_id")
			.notNull()
			.references(() => user.id, { onDelete: "restrict" }),
		...timestamps,
	},
	(table) => [
		check(
			"subscriptions_period_check",
			sql`${table.endsAt} > ${table.startsAt}`
		),
		check("subscriptions_price_check", sql`${table.priceDirham} >= 0`),
		// Live periods of one person never overlap: exclusion constraint
		// `subscriptions_no_overlap` (custom SQL in migrations).
		unique("subscriptions_id_user_unique").on(table.id, table.userId),
		foreignKey({
			columns: [table.renewedFromId],
			foreignColumns: [table.id],
			name: "subscriptions_renewed_from_fkey",
		}).onDelete("restrict"),
		index("subscriptions_user_idx").on(table.userId),
		index("subscriptions_status_ends_idx").on(table.status, table.endsAt),
	]
);

/** Manually recorded payments; refunds are separate rows, never edits. */
export const payments = pgTable(
	"payments",
	{
		amountDirham: integer("amount_dirham").notNull(),
		/** Day pass of a walk-in guest (exclusive with subscription_id). */
		bookingId: uuid("booking_id").references(() => bookings.id, {
			onDelete: "restrict",
		}),
		/** Receivable this payment settles (overtime, day pass, room fee). */
		chargeId: uuid("charge_id").references(() => charges.id, {
			onDelete: "restrict",
		}),
		createdAt: timestamp("created_at", { withTimezone: true })
			.defaultNow()
			.notNull(),
		id: uuid("id").primaryKey().defaultRandom(),
		kind: paymentKind("kind").default("payment").notNull(),
		method: paymentMethod("method").notNull(),
		note: text("note"),
		receivedAt: timestamp("received_at", { withTimezone: true })
			.defaultNow()
			.notNull(),
		receivedBy: text("received_by")
			.notNull()
			.references(() => user.id, { onDelete: "restrict" }),
		reference: text("reference"),
		subscriptionId: uuid("subscription_id").references(() => subscriptions.id, {
			onDelete: "restrict",
		}),
	},
	(table) => [
		check("payments_amount_check", sql`${table.amountDirham} > 0`),
		check(
			"payments_one_target_check",
			sql`num_nonnulls(${table.subscriptionId}, ${table.bookingId}, ${table.chargeId}) = 1`
		),
		index("payments_charge_idx").on(table.chargeId),
		index("payments_booking_idx").on(table.bookingId),
		index("payments_subscription_idx").on(table.subscriptionId),
		index("payments_received_at_idx").on(table.receivedAt),
	]
);

/** Append-only credit ledger. Balance = SUM(delta) per subscription and credit type. */
export const creditLedger = pgTable(
	"credit_ledger",
	{
		actorId: text("actor_id").references(() => user.id, {
			onDelete: "set null",
		}),
		bookingId: uuid("booking_id"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.defaultNow()
			.notNull(),
		creditType: creditType("credit_type").notNull(),
		delta: integer("delta").notNull(),
		/** For rollover lots: when the carried-over credit lapses (job writes an expiration). */
		expiresAt: timestamp("expires_at", { withTimezone: true }),
		id: bigint("id", { mode: "number" })
			.primaryKey()
			.generatedAlwaysAsIdentity(),
		/** Makes grants, rollovers and expirations exactly-once (e.g. "grant:<subscription>:<type>"). */
		idempotencyKey: text("idempotency_key").unique(),
		note: text("note"),
		reason: ledgerReason("reason").notNull(),
		subscriptionId: uuid("subscription_id")
			.notNull()
			.references(() => subscriptions.id, { onDelete: "restrict" }),
	},
	(table) => [
		check("credit_ledger_delta_check", sql`${table.delta} <> 0`),
		index("credit_ledger_subscription_type_idx").on(
			table.subscriptionId,
			table.creditType
		),
		index("credit_ledger_booking_idx").on(table.bookingId),
		// The booking must belong to the same subscription.
		foreignKey({
			columns: [table.bookingId, table.subscriptionId],
			foreignColumns: [bookings.id, bookings.subscriptionId],
			name: "credit_ledger_booking_subscription_fkey",
		}).onDelete("restrict"),
		// A booking is charged (and reversed) at most once per credit type.
		uniqueIndex("credit_ledger_booking_once_idx")
			.on(table.bookingId, table.creditType, table.reason)
			.where(
				sql`${table.bookingId} is not null and ${table.reason} in ('usage', 'reversal')`
			),
	]
);

/**
 * Receivables (amount due), separate from money received (payments). The amount is
 * immutable; discounts, waivers and corrections are linked adjustment rows.
 */
export const charges = pgTable(
	"charges",
	{
		amountDirham: integer("amount_dirham").notNull(),
		approvedAt: timestamp("approved_at", { withTimezone: true }),
		approvedBy: text("approved_by").references(() => user.id, {
			onDelete: "restrict",
		}),
		bookingId: uuid("booking_id").references(() => bookings.id, {
			onDelete: "restrict",
		}),
		createdAt: timestamp("created_at", { withTimezone: true })
			.defaultNow()
			.notNull(),
		createdBy: text("created_by").references(() => user.id, {
			onDelete: "set null",
		}),
		description: text("description").notNull(),
		guestId: uuid("guest_id").references(() => guests.id, {
			onDelete: "restrict",
		}),
		id: uuid("id").primaryKey().defaultRandom(),
		kind: chargeKind("kind").notNull(),
		overtimeSessionId: uuid("overtime_session_id")
			.unique()
			.references(() => overtimeSessions.id, { onDelete: "restrict" }),
		/** Set when an automatic charge hit the review cap; payments wait for approval. */
		requiresReview: boolean("requires_review").default(false).notNull(),
		userId: text("user_id").references(() => user.id, {
			onDelete: "restrict",
		}),
	},
	(table) => [
		check("charges_amount_check", sql`${table.amountDirham} >= 0`),
		check(
			"charges_one_owner_check",
			sql`num_nonnulls(${table.userId}, ${table.guestId}) = 1`
		),
		check(
			"charges_approval_check",
			sql`(${table.approvedAt} is null) = (${table.approvedBy} is null)`
		),
		index("charges_user_idx").on(table.userId, table.createdAt),
		index("charges_guest_idx").on(table.guestId, table.createdAt),
		index("charges_booking_idx").on(table.bookingId),
	]
);

/** Append-only changes to a charge's amount due (never edits or deletes). */
export const chargeAdjustments = pgTable(
	"charge_adjustments",
	{
		actorId: text("actor_id")
			.notNull()
			.references(() => user.id, { onDelete: "restrict" }),
		chargeId: uuid("charge_id")
			.notNull()
			.references(() => charges.id, { onDelete: "restrict" }),
		createdAt: timestamp("created_at", { withTimezone: true })
			.defaultNow()
			.notNull(),
		deltaDirham: integer("delta_dirham").notNull(),
		id: bigint("id", { mode: "number" })
			.primaryKey()
			.generatedAlwaysAsIdentity(),
		/** Makes recomputations (e.g. after an attendance correction) exactly-once. */
		idempotencyKey: text("idempotency_key").unique(),
		kind: chargeAdjustmentKind("kind").notNull(),
		reason: text("reason").notNull(),
	},
	(table) => [
		check("charge_adjustments_delta_check", sql`${table.deltaDirham} <> 0`),
		check(
			"charge_adjustments_kind_sign_check",
			sql`${table.kind} = 'correction' or ${table.deltaDirham} < 0`
		),
		index("charge_adjustments_charge_idx").on(table.chargeId),
	]
);
