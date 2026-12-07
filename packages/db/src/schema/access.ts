import { sql } from "drizzle-orm";
import {
	bigint,
	boolean,
	check,
	foreignKey,
	index,
	jsonb,
	pgTable,
	text,
	timestamp,
	unique,
	uniqueIndex,
	uuid,
} from "drizzle-orm/pg-core";

import { session, user } from "./auth";
import { bookings } from "./bookings";
import {
	accessDirection,
	accessMethod,
	accessResult,
	deviceKind,
	subscriberDeviceStatus,
	timestamps,
} from "./enums";
import { guests } from "./guests";
import { accessPoints, locations } from "./locations";

/**
 * Staff-installed access hardware (scanners, door/turnstile controllers, simulators).
 * Authenticated by an API key; only its hash is stored. Bound to one access point.
 */
export const devices = pgTable(
	"devices",
	{
		accessPointId: uuid("access_point_id").references(() => accessPoints.id, {
			onDelete: "restrict",
		}),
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
		index("devices_access_point_idx").on(table.accessPointId),
	]
);

/**
 * A subscriber's phone/browser enrolled to show QR codes. Identity is a
 * non-extractable WebCrypto key pair generated on the device: only the public
 * key (JWK) and its thumbprint are stored. This is software-bound, not
 * hardware-attested. The number of active devices per person is limited by
 * the `access.maxSubscriberDevices` setting (trigger `subscriber_devices_limit`).
 */
export const subscriberDevices = pgTable(
	"subscriber_devices",
	{
		approvedAt: timestamp("approved_at", { withTimezone: true }),
		approvedBy: text("approved_by").references(() => user.id, {
			onDelete: "set null",
		}),
		id: uuid("id").primaryKey().defaultRandom(),
		keyThumbprint: text("key_thumbprint").notNull().unique(),
		label: text("label").notNull(),
		lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
		publicKeyJwk: jsonb("public_key_jwk")
			.$type<Record<string, unknown>>()
			.notNull(),
		replacesId: uuid("replaces_id"),
		revokedAt: timestamp("revoked_at", { withTimezone: true }),
		revokedBy: text("revoked_by").references(() => user.id, {
			onDelete: "set null",
		}),
		revokeReason: text("revoke_reason"),
		status: subscriberDeviceStatus("status").default("pending").notNull(),
		userId: text("user_id")
			.notNull()
			.references(() => user.id, { onDelete: "restrict" }),
		...timestamps,
	},
	(table) => [
		check(
			"subscriber_devices_approved_check",
			sql`${table.status} = 'pending' or ${table.approvedAt} is not null`
		),
		check(
			"subscriber_devices_revoked_check",
			sql`(${table.status} = 'revoked') = (${table.revokedAt} is not null)`
		),
		unique("subscriber_devices_id_user_unique").on(table.id, table.userId),
		foreignKey({
			columns: [table.replacesId],
			foreignColumns: [table.id],
			name: "subscriber_devices_replaces_fkey",
		}).onDelete("restrict"),
		index("subscriber_devices_user_idx").on(table.userId, table.status),
	]
);

/**
 * Single-use QR credential, valid 30 s, bound to an enrolled device (and the
 * session that requested it). Only the SHA-256 of the token is stored.
 * Redemption is refused if the device was revoked (trigger `qr_tokens_redeem_guard`).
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
		sessionId: text("session_id").references(() => session.id, {
			onDelete: "cascade",
		}),
		subscriberDeviceId: uuid("subscriber_device_id").notNull(),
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
		// The device must be the token owner's own device.
		foreignKey({
			columns: [table.subscriberDeviceId, table.userId],
			foreignColumns: [subscriberDevices.id, subscriberDevices.userId],
			name: "qr_tokens_subscriber_device_fkey",
		}).onDelete("cascade"),
		index("qr_tokens_user_idx").on(table.userId),
		index("qr_tokens_expires_idx").on(table.expiresAt),
		index("qr_tokens_subscriber_device_idx").on(table.subscriberDeviceId),
	]
);

/**
 * Presence of one person (registered user XOR guest) inside a zone, from a
 * verified entry until a verified, manual or system exit.
 */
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
		guestId: uuid("guest_id").references(() => guests.id, {
			onDelete: "restrict",
		}),
		id: uuid("id").primaryKey().defaultRandom(),
		locationId: uuid("location_id").references(() => locations.id, {
			onDelete: "restrict",
		}),
		/** Set once by the closing-time job when the visit is still open (no fake exit is written). */
		reviewFlaggedAt: timestamp("review_flagged_at", { withTimezone: true }),
		userId: text("user_id").references(() => user.id, {
			onDelete: "restrict",
		}),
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
		check(
			"visits_one_owner_check",
			sql`num_nonnulls(${table.userId}, ${table.guestId}) = 1`
		),
		uniqueIndex("visits_one_open_per_user_idx")
			.on(table.userId)
			.where(sql`${table.checkedOutAt} is null`),
		uniqueIndex("visits_one_open_per_guest_idx")
			.on(table.guestId)
			.where(sql`${table.checkedOutAt} is null`),
		index("visits_checked_in_at_idx").on(table.checkedInAt),
		index("visits_booking_idx").on(table.bookingId),
		index("visits_user_checked_in_idx").on(table.userId, table.checkedInAt),
		index("visits_guest_checked_in_idx").on(table.guestId, table.checkedInAt),
		index("visits_open_location_idx")
			.on(table.locationId)
			.where(sql`${table.checkedOutAt} is null`),
		// A visit can only be linked to the visitor's own booking.
		foreignKey({
			columns: [table.bookingId, table.userId],
			foreignColumns: [bookings.id, bookings.userId],
			name: "visits_booking_user_fkey",
		}).onDelete("restrict"),
		foreignKey({
			columns: [table.bookingId, table.guestId],
			foreignColumns: [bookings.id, bookings.guestId],
			name: "visits_booking_guest_fkey",
		}).onDelete("restrict"),
	]
);

/**
 * Append-only log of every access decision with its explicit direction.
 * `result = granted` is an authorization decision only; `door_confirmed_at` is
 * set only from verified hardware feedback (never by the simulator).
 */
export const accessEvents = pgTable(
	"access_events",
	{
		accessPointId: uuid("access_point_id")
			.notNull()
			.references(() => accessPoints.id, { onDelete: "restrict" }),
		actorId: text("actor_id").references(() => user.id, {
			onDelete: "set null",
		}),
		denyReason: text("deny_reason"),
		deviceId: uuid("device_id").references(() => devices.id, {
			onDelete: "set null",
		}),
		direction: accessDirection("direction").notNull(),
		doorConfirmedAt: timestamp("door_confirmed_at", { withTimezone: true }),
		guestId: uuid("guest_id").references(() => guests.id, {
			onDelete: "restrict",
		}),
		id: bigint("id", { mode: "number" })
			.primaryKey()
			.generatedAlwaysAsIdentity(),
		method: accessMethod("method").notNull(),
		occurredAt: timestamp("occurred_at", { withTimezone: true })
			.defaultNow()
			.notNull(),
		qrTokenId: uuid("qr_token_id").references(() => qrTokens.id, {
			onDelete: "set null",
		}),
		result: accessResult("result").notNull(),
		userId: text("user_id").references(() => user.id, {
			onDelete: "restrict",
		}),
		visitId: uuid("visit_id").references(() => visits.id, {
			onDelete: "restrict",
		}),
	},
	(table) => [
		check(
			"access_events_owner_check",
			sql`num_nonnulls(${table.userId}, ${table.guestId}) <= 1 and (${table.result} = 'denied' or num_nonnulls(${table.userId}, ${table.guestId}) = 1)`
		),
		check(
			"access_events_reason_check",
			sql`(${table.result} = 'denied') = (${table.denyReason} is not null)`
		),
		check(
			"access_events_door_check",
			sql`${table.doorConfirmedAt} is null or ${table.result} = 'granted'`
		),
		// A redeemed QR token produces at most one granted event.
		uniqueIndex("access_events_qr_granted_idx")
			.on(table.qrTokenId)
			.where(
				sql`${table.qrTokenId} is not null and ${table.result} = 'granted'`
			),
		index("access_events_occurred_idx").on(table.occurredAt),
		index("access_events_point_idx").on(table.accessPointId, table.occurredAt),
		index("access_events_user_idx").on(table.userId, table.occurredAt),
	]
);
