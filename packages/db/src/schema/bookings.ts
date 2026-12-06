import { sql } from "drizzle-orm";
import {
	check,
	index,
	pgTable,
	text,
	timestamp,
	uuid,
} from "drizzle-orm/pg-core";

import { user } from "./auth";
import { subscriptions } from "./billing";
import { spaces } from "./catalog";
import { bookingSource, bookingStatus, timestamps } from "./enums";

/**
 * Bookings hold a half-open period [starts_at, ends_at). Daily bookings span the
 * local business day. Capacity and per-user overlap are enforced in the database
 * (trigger + exclusion constraint, see migration "booking_integrity").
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
		spaceId: uuid("space_id")
			.notNull()
			.references(() => spaces.id, { onDelete: "restrict" }),
		startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
		status: bookingStatus("status").default("confirmed").notNull(),
		subscriptionId: uuid("subscription_id").references(() => subscriptions.id, {
			onDelete: "restrict",
		}),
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
	]
);
