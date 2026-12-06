import { sql } from "drizzle-orm";
import {
	boolean,
	check,
	foreignKey,
	index,
	pgTable,
	text,
	timestamp,
	uniqueIndex,
	uuid,
} from "drizzle-orm/pg-core";

import { user } from "./auth";
import { bookings } from "./bookings";
import { accessMethod, deviceKind } from "./enums";

/** Registered access devices (scanners, doors, turnstiles, simulators). Only a key hash is stored. */
export const devices = pgTable(
	"devices",
	{
		apiKeyHash: text("api_key_hash").notNull().unique(),
		createdAt: timestamp("created_at", { withTimezone: true })
			.defaultNow()
			.notNull(),
		createdBy: text("created_by").references(() => user.id, {
			onDelete: "set null",
		}),
		id: uuid("id").primaryKey().defaultRandom(),
		isActive: boolean("is_active").default(true).notNull(),
		kind: deviceKind("kind").notNull(),
		lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
		name: text("name").notNull(),
		revokedAt: timestamp("revoked_at", { withTimezone: true }),
	},
	(table) => [
		check(
			"devices_revoked_check",
			sql`${table.revokedAt} is null or ${table.isActive} = false`
		),
	]
);

/**
 * Short-lived single-use QR tokens. The QR holds only a random token; the server
 * stores its SHA-256 hash. Redemption is one atomic UPDATE ... WHERE redeemed_at IS NULL.
 */
export const qrTokens = pgTable(
	"qr_tokens",
	{
		expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
		id: uuid("id").primaryKey().defaultRandom(),
		issuedAt: timestamp("issued_at", { withTimezone: true })
			.defaultNow()
			.notNull(),
		redeemedAt: timestamp("redeemed_at", { withTimezone: true }),
		redeemedDeviceId: uuid("redeemed_device_id").references(() => devices.id, {
			onDelete: "set null",
		}),
		tokenHash: text("token_hash").notNull().unique(),
		userId: text("user_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" }),
	},
	(table) => [
		check(
			"qr_tokens_expiry_check",
			sql`${table.expiresAt} > ${table.issuedAt}`
		),
		check(
			"qr_tokens_redeemed_check",
			sql`${table.redeemedDeviceId} is null or ${table.redeemedAt} is not null`
		),
		index("qr_tokens_user_idx").on(table.userId),
		index("qr_tokens_expires_idx").on(table.expiresAt),
	]
);

/** Entry/exit records. At most one open visit (no exit yet) per person. */
export const visits = pgTable(
	"visits",
	{
		bookingId: uuid("booking_id"),
		checkedInAt: timestamp("checked_in_at", { withTimezone: true })
			.defaultNow()
			.notNull(),
		checkedInBy: text("checked_in_by").references(() => user.id, {
			onDelete: "set null",
		}),
		checkedOutAt: timestamp("checked_out_at", { withTimezone: true }),
		checkedOutBy: text("checked_out_by").references(() => user.id, {
			onDelete: "set null",
		}),
		checkInDeviceId: uuid("check_in_device_id").references(() => devices.id, {
			onDelete: "set null",
		}),
		checkInMethod: accessMethod("check_in_method").notNull(),
		checkOutMethod: accessMethod("check_out_method"),
		id: uuid("id").primaryKey().defaultRandom(),
		userId: text("user_id")
			.notNull()
			.references(() => user.id, { onDelete: "restrict" }),
	},
	(table) => [
		check(
			"visits_checkout_check",
			sql`${table.checkedOutAt} is null or ${table.checkedOutAt} >= ${table.checkedInAt}`
		),
		check(
			"visits_checkout_method_check",
			sql`(${table.checkedOutAt} is null) = (${table.checkOutMethod} is null)`
		),
		uniqueIndex("visits_one_open_per_user_idx")
			.on(table.userId)
			.where(sql`${table.checkedOutAt} is null`),
		index("visits_checked_in_at_idx").on(table.checkedInAt),
		index("visits_booking_idx").on(table.bookingId),
		index("visits_user_checked_in_idx").on(table.userId, table.checkedInAt),
		// A visit can only be linked to the visitor's own booking.
		foreignKey({
			columns: [table.bookingId, table.userId],
			foreignColumns: [bookings.id, bookings.userId],
			name: "visits_booking_user_fkey",
		}).onDelete("restrict"),
	]
);
