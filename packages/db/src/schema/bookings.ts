import { sql } from "drizzle-orm";
import {
	check,
	foreignKey,
	index,
	jsonb,
	pgTable,
	text,
	timestamp,
	unique,
	uuid,
} from "drizzle-orm/pg-core";

import { user } from "./auth";
import { subscriptions } from "./billing";
import { spaces } from "./catalog";
import { bookingSource, bookingStatus, timestamps } from "./enums";
import { guests } from "./guests";

/** Frozen overtime policy (amounts in dirhams). */
export interface OvertimeTerms {
	autoChargeCapDirham: number | null;
	/** Maximum automatically billed minutes (Phase 6 closure; absent in older snapshots). */
	autoChargeCapMinutes?: number | null;
	graceMinutes: number;
	maxExtensionMinutes: number | null;
	noticeMinutes: number;
	policyId: string;
	rateDirhamPerHour: number;
	rounding: "half_up" | "up" | "down";
	unitMinutes: number;
}

/**
 * Bookings hold a half-open period [starts_at, ends_at). Daily bookings span the
 * local business day. Capacity and per-user overlap are enforced in the database
 * (trigger + exclusion constraint per person and space type, see migrations
 * "booking_integrity" and "booking_overlap_per_space_type").
 */
export const bookings = pgTable(
	"bookings",
	{
		cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
		cancelledBy: text("cancelled_by").references(() => user.id, {
			onDelete: "set null",
		}),
		cancelReason: text("cancel_reason"),
		/** Space-level presence (distinct from building visits). */
		checkedInAt: timestamp("checked_in_at", { withTimezone: true }),
		checkedOutAt: timestamp("checked_out_at", { withTimezone: true }),
		createdBy: text("created_by").references(() => user.id, {
			onDelete: "set null",
		}),
		endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
		guestId: uuid("guest_id").references(() => guests.id, {
			onDelete: "restrict",
		}),
		id: uuid("id").primaryKey().defaultRandom(),
		/** End before the first extension; overtime is measured from it. */
		originalEndsAt: timestamp("original_ends_at", { withTimezone: true }),
		/** Overtime tariff and policy shown to the booker and frozen at booking time (null: no overtime billing). */
		overtimeTerms: jsonb("overtime_terms").$type<OvertimeTerms>(),
		/** Rescheduling = cancel this booking and create a new one pointing back to it. */
		rescheduledFromId: uuid("rescheduled_from_id").unique(),
		source: bookingSource("source").default("self").notNull(),
		spaceId: uuid("space_id").notNull(),
		/**
		 * Copy of the space's type, filled by trigger `bookings_space_type_fill`
		 * (callers leave it empty) and kept consistent by a composite FK.
		 */
		spaceTypeId: uuid("space_type_id")
			.notNull()
			.$defaultFn(() => null as unknown as string),
		startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
		status: bookingStatus("status").default("confirmed").notNull(),
		subscriptionId: uuid("subscription_id"),
		/** Exactly one owner: a registered user or a walk-in guest. */
		userId: text("user_id").references(() => user.id, {
			onDelete: "restrict",
		}),
		...timestamps,
	},
	(table) => [
		check("bookings_period_check", sql`${table.endsAt} > ${table.startsAt}`),
		check(
			"bookings_cancel_check",
			sql`(${table.status} = 'cancelled') = (${table.cancelledAt} is not null)`
		),
		index("bookings_space_starts_idx").on(table.spaceId, table.startsAt),
		index("bookings_user_starts_idx").on(table.userId, table.startsAt),
		index("bookings_status_ends_idx").on(table.status, table.endsAt),
		index("bookings_user_type_starts_idx").on(
			table.userId,
			table.spaceTypeId,
			table.startsAt
		),
		foreignKey({
			columns: [table.spaceId, table.spaceTypeId],
			foreignColumns: [spaces.id, spaces.spaceTypeId],
			name: "bookings_space_type_fkey",
		})
			.onDelete("restrict")
			.onUpdate("cascade"),
		// The subscription paying for a booking must be the booker's own.
		foreignKey({
			columns: [table.subscriptionId, table.userId],
			foreignColumns: [subscriptions.id, subscriptions.userId],
			name: "bookings_subscription_user_fkey",
		}).onDelete("restrict"),
		// Targets for composite foreign keys from visits and credit_ledger.
		check(
			"bookings_one_owner_check",
			sql`num_nonnulls(${table.userId}, ${table.guestId}) = 1`
		),
		// Guests have no subscriptions; a guest booking is paid as a day pass (payments.booking_id).
		check(
			"bookings_guest_no_subscription_check",
			sql`${table.guestId} is null or ${table.subscriptionId} is null`
		),
		foreignKey({
			columns: [table.rescheduledFromId],
			foreignColumns: [table.id],
			name: "bookings_rescheduled_from_fkey",
		}).onDelete("restrict"),
		index("bookings_guest_starts_idx").on(table.guestId, table.startsAt),
		unique("bookings_id_user_unique").on(table.id, table.userId),
		unique("bookings_id_guest_unique").on(table.id, table.guestId),
		unique("bookings_id_subscription_unique").on(
			table.id,
			table.subscriptionId
		),
	]
);
