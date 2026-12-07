import { sql } from "drizzle-orm";
import {
	bigint,
	index,
	jsonb,
	pgTable,
	primaryKey,
	text,
	timestamp,
	uuid,
} from "drizzle-orm/pg-core";

import { user } from "./auth";
import { notificationType, staffPermission } from "./enums";

/**
 * Financial permissions granted to a receptionist. None by default; read on every
 * protected request, so grants and revocations apply immediately. History is in audit_logs.
 */
export const staffPermissions = pgTable(
	"staff_permissions",
	{
		grantedAt: timestamp("granted_at", { withTimezone: true })
			.defaultNow()
			.notNull(),
		grantedBy: text("granted_by")
			.notNull()
			.references(() => user.id, { onDelete: "restrict" }),
		permission: staffPermission("permission").notNull(),
		userId: text("user_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" }),
	},
	(table) => [primaryKey({ columns: [table.userId, table.permission] })]
);

/** In-app notifications. Text is rendered client-side from `type` + `data` in the user's locale. */
export const notifications = pgTable(
	"notifications",
	{
		createdAt: timestamp("created_at", { withTimezone: true })
			.defaultNow()
			.notNull(),
		data: jsonb("data").$type<Record<string, unknown>>().default({}).notNull(),
		/** Business idempotency: the same event never notifies twice (e.g. "booking_expiring:<id>"). */
		dedupeKey: text("dedupe_key").unique(),
		/** In-app channel: set when the client first fetched it (creation ≠ delivery ≠ read). */
		deliveredAt: timestamp("delivered_at", { withTimezone: true }),
		id: uuid("id").primaryKey().defaultRandom(),
		readAt: timestamp("read_at", { withTimezone: true }),
		type: notificationType("type").notNull(),
		userId: text("user_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" }),
	},
	(table) => [
		index("notifications_user_created_idx").on(table.userId, table.createdAt),
		index("notifications_unread_idx")
			.on(table.userId)
			.where(sql`${table.readAt} is null`),
	]
);

/** Admin-editable configuration (timezone, QR TTL, opening hours, ...). */
export const systemSettings = pgTable("system_settings", {
	key: text("key").primaryKey(),
	updatedAt: timestamp("updated_at", { withTimezone: true })
		.defaultNow()
		.notNull(),
	updatedBy: text("updated_by").references(() => user.id, {
		onDelete: "set null",
	}),
	value: jsonb("value").notNull(),
});

/** Append-only audit trail of privileged actions. */
export const auditLogs = pgTable(
	"audit_logs",
	{
		action: text("action").notNull(),
		actorId: text("actor_id").references(() => user.id, {
			onDelete: "set null",
		}),
		createdAt: timestamp("created_at", { withTimezone: true })
			.defaultNow()
			.notNull(),
		data: jsonb("data").$type<Record<string, unknown>>(),
		entityId: text("entity_id"),
		entityType: text("entity_type").notNull(),
		id: bigint("id", { mode: "number" })
			.primaryKey()
			.generatedAlwaysAsIdentity(),
		ipAddress: text("ip_address"),
		requestId: uuid("request_id"),
	},
	(table) => [
		index("audit_logs_entity_idx").on(table.entityType, table.entityId),
		index("audit_logs_created_idx").on(table.createdAt),
		index("audit_logs_actor_idx").on(table.actorId),
	]
);
