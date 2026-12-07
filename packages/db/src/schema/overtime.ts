import { sql } from "drizzle-orm";
import {
	boolean,
	check,
	index,
	integer,
	jsonb,
	pgTable,
	text,
	timestamp,
	uniqueIndex,
	uuid,
} from "drizzle-orm/pg-core";

import { user } from "./auth";
import { bookings, type OvertimeTerms } from "./bookings";
import { plans, spaceTypes } from "./catalog";
import {
	billingRounding,
	overtimeEndReason,
	overtimeStatus,
	timestamps,
} from "./enums";
import { guests } from "./guests";

/**
 * Overtime tariffs set by the admin. The highest `priority` matching policy wins
 * (ties: plan + space type, then plan, then space type, then global). No matching
 * active policy means no automatic overtime billing.
 */
export const overtimePolicies = pgTable(
	"overtime_policies",
	{
		autoChargeCapDirham: integer("auto_charge_cap_dirham"),
		/** Automatic billing stops at the first cap reached (money or minutes); at least one is required. */
		autoChargeCapMinutes: integer("auto_charge_cap_minutes"),
		createdBy: text("created_by").references(() => user.id, {
			onDelete: "set null",
		}),
		graceMinutes: integer("grace_minutes").default(0).notNull(),
		id: uuid("id").primaryKey().defaultRandom(),
		isActive: boolean("is_active").default(true).notNull(),
		maxExtensionMinutes: integer("max_extension_minutes"),
		name: text("name").notNull(),
		noticeMinutes: integer("notice_minutes").default(15).notNull(),
		planId: uuid("plan_id").references(() => plans.id, {
			onDelete: "restrict",
		}),
		priority: integer("priority").default(0).notNull(),
		rateDirhamPerHour: integer("rate_dirham_per_hour").notNull(),
		rounding: billingRounding("rounding").default("half_up").notNull(),
		spaceTypeId: uuid("space_type_id").references(() => spaceTypes.id, {
			onDelete: "restrict",
		}),
		unitMinutes: integer("unit_minutes").default(1).notNull(),
		...timestamps,
	},
	(table) => [
		check("overtime_policies_rate_check", sql`${table.rateDirhamPerHour} > 0`),
		check(
			"overtime_policies_unit_check",
			sql`${table.unitMinutes} between 1 and 240`
		),
		check(
			"overtime_policies_minutes_check",
			sql`${table.graceMinutes} >= 0 and ${table.noticeMinutes} >= 0 and (${table.maxExtensionMinutes} is null or ${table.maxExtensionMinutes} > 0)`
		),
		check(
			"overtime_policies_cap_check",
			sql`(${table.autoChargeCapDirham} is null or ${table.autoChargeCapDirham} > 0) and (${table.autoChargeCapMinutes} is null or ${table.autoChargeCapMinutes} > 0)`
		),
		check(
			"overtime_policies_cap_required",
			sql`num_nonnulls(${table.autoChargeCapDirham}, ${table.autoChargeCapMinutes}) >= 1`
		),
	]
);

/**
 * Time spent in a booked space after its original end. Amounts are derived from
 * server timestamps and the frozen terms, never from client clocks; one row per booking.
 */
export const overtimeSessions = pgTable(
	"overtime_sessions",
	{
		amountDirham: integer("amount_dirham"),
		billableMinutes: integer("billable_minutes"),
		billingStartsAt: timestamp("billing_starts_at", {
			withTimezone: true,
		}).notNull(),
		bookingId: uuid("booking_id")
			.notNull()
			.references(() => bookings.id, { onDelete: "restrict" }),
		endedAt: timestamp("ended_at", { withTimezone: true }),
		endedBy: text("ended_by").references(() => user.id, {
			onDelete: "set null",
		}),
		endReason: overtimeEndReason("end_reason"),
		guestId: uuid("guest_id").references(() => guests.id, {
			onDelete: "restrict",
		}),
		id: uuid("id").primaryKey().defaultRandom(),
		scheduledEndAt: timestamp("scheduled_end_at", {
			withTimezone: true,
		}).notNull(),
		startedAt: timestamp("started_at", { withTimezone: true })
			.defaultNow()
			.notNull(),
		status: overtimeStatus("status").default("running").notNull(),
		terms: jsonb("terms").$type<OvertimeTerms>().notNull(),
		/** Staying while the capacity is needed by another booking (vacate requested). */
		unauthorizedSince: timestamp("unauthorized_since", { withTimezone: true }),
		userId: text("user_id").references(() => user.id, {
			onDelete: "restrict",
		}),
	},
	(table) => [
		uniqueIndex("overtime_sessions_booking_idx").on(table.bookingId),
		check(
			"overtime_sessions_one_owner_check",
			sql`num_nonnulls(${table.userId}, ${table.guestId}) = 1`
		),
		check(
			"overtime_sessions_end_check",
			sql`(${table.status} = 'running') = (${table.endedAt} is null) and (${table.endedAt} is null or ${table.endedAt} >= ${table.scheduledEndAt}) and (${table.endedAt} is null) = (${table.endReason} is null) and (${table.endedAt} is null) = (${table.amountDirham} is null)`
		),
		check(
			"overtime_sessions_billing_check",
			sql`${table.billingStartsAt} >= ${table.scheduledEndAt}`
		),
		index("overtime_sessions_running_idx")
			.on(table.status)
			.where(sql`${table.status} = 'running'`),
	]
);
