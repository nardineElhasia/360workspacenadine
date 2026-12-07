import { sql } from "drizzle-orm";
import {
	bigint,
	check,
	index,
	integer,
	pgTable,
	text,
	timestamp,
	uuid,
} from "drizzle-orm/pg-core";

import { devices, visits } from "./access";
import { user } from "./auth";
import { bookings } from "./bookings";
import { offlineOperationKind, offlineOperationStatus } from "./enums";
import { guests } from "./guests";

/** Audited time corrections of a visit or a space check-in (original and new value kept). */
export const attendanceCorrections = pgTable(
	"attendance_corrections",
	{
		actorId: text("actor_id")
			.notNull()
			.references(() => user.id, { onDelete: "restrict" }),
		bookingId: uuid("booking_id").references(() => bookings.id, {
			onDelete: "restrict",
		}),
		createdAt: timestamp("created_at", { withTimezone: true })
			.defaultNow()
			.notNull(),
		field: text("field").notNull(),
		/** Change of the amount due caused by this correction (applied as a charge adjustment). */
		financialDeltaDirham: integer("financial_delta_dirham"),
		id: bigint("id", { mode: "number" })
			.primaryKey()
			.generatedAlwaysAsIdentity(),
		newValue: timestamp("new_value", { withTimezone: true }).notNull(),
		oldValue: timestamp("old_value", { withTimezone: true }),
		reason: text("reason").notNull(),
		visitId: uuid("visit_id").references(() => visits.id, {
			onDelete: "restrict",
		}),
	},
	(table) => [
		check(
			"attendance_corrections_target_check",
			sql`num_nonnulls(${table.visitId}, ${table.bookingId}) = 1`
		),
		check(
			"attendance_corrections_field_check",
			sql`${table.field} in ('checked_in_at', 'checked_out_at')`
		),
		check(
			"attendance_corrections_reason_check",
			sql`length(trim(${table.reason})) >= 3`
		),
		index("attendance_corrections_visit_idx").on(table.visitId),
	]
);

/**
 * Entries/exits recorded at an approved reception device while offline. `id` is the
 * client's operation id (idempotent re-send); `occurred_at` is the device clock, which is
 * validated against `received_at` and never trusted blindly.
 */
export const offlineOperations = pgTable(
	"offline_operations",
	{
		deviceId: uuid("device_id")
			.notNull()
			.references(() => devices.id, { onDelete: "restrict" }),
		guestId: uuid("guest_id").references(() => guests.id, {
			onDelete: "restrict",
		}),
		id: uuid("id").primaryKey(),
		kind: offlineOperationKind("kind").notNull(),
		occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
		receivedAt: timestamp("received_at", { withTimezone: true })
			.defaultNow()
			.notNull(),
		resolution: text("resolution"),
		resolvedAt: timestamp("resolved_at", { withTimezone: true }),
		resolvedBy: text("resolved_by").references(() => user.id, {
			onDelete: "restrict",
		}),
		reviewReason: text("review_reason"),
		staffId: text("staff_id")
			.notNull()
			.references(() => user.id, { onDelete: "restrict" }),
		status: offlineOperationStatus("status").notNull(),
		userId: text("user_id").references(() => user.id, {
			onDelete: "restrict",
		}),
		visitId: uuid("visit_id").references(() => visits.id, {
			onDelete: "restrict",
		}),
	},
	(table) => [
		check(
			"offline_operations_one_owner_check",
			sql`num_nonnulls(${table.userId}, ${table.guestId}) = 1`
		),
		check(
			"offline_operations_review_check",
			sql`(${table.status} = 'applied') or ${table.reviewReason} is not null`
		),
		index("offline_operations_status_idx").on(table.status, table.receivedAt),
	]
);
