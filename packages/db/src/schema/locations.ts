import { sql } from "drizzle-orm";
import {
	type AnyPgColumn,
	boolean,
	check,
	index,
	integer,
	pgTable,
	text,
	uuid,
} from "drizzle-orm/pg-core";

import { accessPointMode, deviceKind, locationKind, timestamps } from "./enums";

/**
 * Site → floor → zone hierarchy (any depth of floors/zones is data, not code).
 * Spaces and access points belong to a location; occupancy is counted per zone.
 */
export const locations = pgTable(
	"locations",
	{
		code: text("code").notNull().unique(),
		id: uuid("id").primaryKey().defaultRandom(),
		isActive: boolean("is_active").default(true).notNull(),
		kind: locationKind("kind").notNull(),
		nameAr: text("name_ar").notNull(),
		nameEn: text("name_en").notNull(),
		parentId: uuid("parent_id").references((): AnyPgColumn => locations.id, {
			onDelete: "restrict",
		}),
		sortOrder: integer("sort_order").default(0).notNull(),
		...timestamps,
	},
	(table) => [
		check(
			"locations_parent_check",
			sql`(${table.kind} = 'site') = (${table.parentId} is null)`
		),
		index("locations_parent_idx").on(table.parentId),
	]
);

/**
 * A physical point where people enter or leave a location (reception desk,
 * door, turnstile). The configured mode decides the allowed direction; only
 * bidirectional points (e.g. a staffed desk) accept a direction from the request.
 */
export const accessPoints = pgTable(
	"access_points",
	{
		code: text("code").notNull().unique(),
		id: uuid("id").primaryKey().defaultRandom(),
		isActive: boolean("is_active").default(true).notNull(),
		kind: deviceKind("kind").notNull(),
		locationId: uuid("location_id")
			.notNull()
			.references(() => locations.id, { onDelete: "restrict" }),
		mode: accessPointMode("mode").notNull(),
		nameAr: text("name_ar").notNull(),
		nameEn: text("name_en").notNull(),
		...timestamps,
	},
	(table) => [index("access_points_location_idx").on(table.locationId)]
);
