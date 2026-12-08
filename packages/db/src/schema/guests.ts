import { sql } from "drizzle-orm";
import {
	type AnyPgColumn,
	check,
	index,
	pgTable,
	text,
	timestamp,
	uniqueIndex,
	uuid,
} from "drizzle-orm/pg-core";

import { user } from "./auth";
import { timestamps } from "./enums";

/**
 * Walk-in visitors recorded by reception. They have no login and no subscriber
 * permissions. Duplicates are merged (merged_into_id), never deleted; personal
 * fields are cleared by anonymization under the retention policy.
 */
export const guests = pgTable(
	"guests",
	{
		anonymizedAt: timestamp("anonymized_at", { withTimezone: true }),
		createdBy: text("created_by").references(() => user.id, {
			onDelete: "set null",
		}),
		email: text("email"),
		fullName: text("full_name").notNull(),
		id: uuid("id").primaryKey().defaultRandom(),
		mergedIntoId: uuid("merged_into_id").references(
			(): AnyPgColumn => guests.id,
			{ onDelete: "restrict" }
		),
		notes: text("notes"),
		phone: text("phone"),
		...timestamps,
	},
	(table) => [
		// Libyan mobile in canonical form (packages/auth/src/validation.ts).
		check(
			"guests_phone_libyan_mobile_check",
			sql`${table.phone} is null or ${table.phone} ~ '^\\+2189[1-5][0-9]{7}$'`
		),
		check(
			"guests_not_merged_into_self",
			sql`${table.mergedIntoId} is null or ${table.mergedIntoId} <> ${table.id}`
		),
		// One live record per phone number; merged and anonymized records are exempt.
		uniqueIndex("guests_phone_live_idx")
			.on(table.phone)
			.where(
				sql`${table.phone} is not null and ${table.mergedIntoId} is null and ${table.anonymizedAt} is null`
			),
		// Anonymization is real: personal fields are cleared (trigger keeps them cleared).
		check(
			"guests_anonymized_check",
			sql`${table.anonymizedAt} is null or (${table.phone} is null and ${table.email} is null and ${table.notes} is null and ${table.fullName} = 'Anonymized guest')`
		),
		index("guests_name_idx").on(table.fullName),
	]
);
