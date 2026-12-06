import { sql } from "drizzle-orm";
import {
	boolean,
	check,
	index,
	integer,
	pgTable,
	primaryKey,
	text,
	unique,
	uuid,
} from "drizzle-orm/pg-core";

import {
	billingUnit,
	bookingMode,
	creditRenewal,
	creditType,
	timestamps,
} from "./enums";

/** Subscription packages. Prices are integer dirhams (1 LYD = 1000 dirhams). */
export const plans = pgTable(
	"plans",
	{
		billingUnit: billingUnit("billing_unit").notNull(),
		code: text("code").notNull().unique(),
		descriptionAr: text("description_ar"),
		descriptionEn: text("description_en"),
		durationDays: integer("duration_days").notNull(),
		id: uuid("id").primaryKey().defaultRandom(),
		internetMbps: integer("internet_mbps"),
		isActive: boolean("is_active").default(true).notNull(),
		maxActiveBookings: integer("max_active_bookings"),
		maxAdvanceDays: integer("max_advance_days"),
		nameAr: text("name_ar").notNull(),
		nameEn: text("name_en").notNull(),
		priceDirham: integer("price_dirham").notNull(),
		sortOrder: integer("sort_order").default(0).notNull(),
		...timestamps,
	},
	(table) => [
		check("plans_price_check", sql`${table.priceDirham} >= 0`),
		check("plans_duration_check", sql`${table.durationDays} > 0`),
		check(
			"plans_internet_check",
			sql`${table.internetMbps} is null or ${table.internetMbps} >= 0`
		),
		check(
			"plans_max_active_bookings_check",
			sql`${table.maxActiveBookings} is null or ${table.maxActiveBookings} > 0`
		),
		check(
			"plans_max_advance_days_check",
			sql`${table.maxAdvanceDays} is null or ${table.maxAdvanceDays} >= 0`
		),
	]
);

/** Credits a plan grants (meeting minutes, printing pages). */
export const planCredits = pgTable(
	"plan_credits",
	{
		amount: integer("amount").notNull(),
		creditType: creditType("credit_type").notNull(),
		planId: uuid("plan_id")
			.notNull()
			.references(() => plans.id, { onDelete: "cascade" }),
		renewal: creditRenewal("renewal").default("monthly").notNull(),
	},
	(table) => [
		primaryKey({ columns: [table.planId, table.creditType] }),
		check("plan_credits_amount_check", sql`${table.amount} > 0`),
	]
);

/** Admin-defined space types; each carries its booking policy. */
export const spaceTypes = pgTable(
	"space_types",
	{
		bookingMode: bookingMode("booking_mode").notNull(),
		cancellationDeadlineMinutes: integer("cancellation_deadline_minutes")
			.default(60)
			.notNull(),
		code: text("code").notNull().unique(),
		consumesCredit: creditType("consumes_credit"),
		id: uuid("id").primaryKey().defaultRandom(),
		isActive: boolean("is_active").default(true).notNull(),
		maxAdvanceDays: integer("max_advance_days").default(14).notNull(),
		maxMinutes: integer("max_minutes"),
		minMinutes: integer("min_minutes"),
		nameAr: text("name_ar").notNull(),
		nameEn: text("name_en").notNull(),
		slotMinutes: integer("slot_minutes"),
		sortOrder: integer("sort_order").default(0).notNull(),
		...timestamps,
	},
	(table) => [
		check(
			"space_types_slot_check",
			sql`${table.bookingMode} = 'daily' or (${table.slotMinutes} is not null and ${table.slotMinutes} > 0)`
		),
		check(
			"space_types_cancellation_check",
			sql`${table.cancellationDeadlineMinutes} >= 0`
		),
		check("space_types_advance_check", sql`${table.maxAdvanceDays} >= 0`),
		check(
			"space_types_minutes_check",
			sql`${table.minMinutes} is null or ${table.maxMinutes} is null or ${table.minMinutes} <= ${table.maxMinutes}`
		),
	]
);

/** Physical bookable spaces. Deactivate instead of deleting to keep history. */
export const spaces = pgTable(
	"spaces",
	{
		capacity: integer("capacity").notNull(),
		code: text("code").notNull().unique(),
		id: uuid("id").primaryKey().defaultRandom(),
		isActive: boolean("is_active").default(true).notNull(),
		nameAr: text("name_ar").notNull(),
		nameEn: text("name_en").notNull(),
		notes: text("notes"),
		spaceTypeId: uuid("space_type_id")
			.notNull()
			.references(() => spaceTypes.id, { onDelete: "restrict" }),
		...timestamps,
	},
	(table) => [
		check("spaces_capacity_check", sql`${table.capacity} > 0`),
		index("spaces_space_type_idx").on(table.spaceTypeId),
		// Target of bookings(space_id, space_type_id), which scopes the per-person overlap rule.
		unique("spaces_id_type_unique").on(table.id, table.spaceTypeId),
	]
);
