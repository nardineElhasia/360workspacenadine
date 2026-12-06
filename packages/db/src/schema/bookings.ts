import { sql } from "drizzle-orm";
import {
	check,
	foreignKey,
	index,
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
		createdBy: text("created_by").references(() => user.id, {
			onDelete: "set null",
		}),
		endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
		id: uuid("id").primaryKey().defaultRandom(),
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
		userId: text("user_id")
			.notNull()
			.references(() => user.id, { onDelete: "restrict" }),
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
		unique("bookings_id_user_unique").on(table.id, table.userId),
		unique("bookings_id_subscription_unique").on(
			table.id,
			table.subscriptionId
		),
	]
);
