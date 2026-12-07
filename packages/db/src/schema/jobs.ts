import { sql } from "drizzle-orm";
import {
	bigint,
	check,
	index,
	integer,
	jsonb,
	pgTable,
	text,
	timestamp,
} from "drizzle-orm/pg-core";

import { jobStatus } from "./enums";

/**
 * Database-backed job queue. `dedupe_key` makes enqueueing idempotent; workers
 * claim rows with FOR UPDATE SKIP LOCKED and a lease (`locked_until`), so a
 * crashed worker's job is picked up again after the lease expires. Retrying a
 * job is safe because every handler's business effect is idempotent too.
 */
export const jobs = pgTable(
	"jobs",
	{
		attempts: integer("attempts").default(0).notNull(),
		createdAt: timestamp("created_at", { withTimezone: true })
			.defaultNow()
			.notNull(),
		dedupeKey: text("dedupe_key").notNull().unique(),
		finishedAt: timestamp("finished_at", { withTimezone: true }),
		id: bigint("id", { mode: "number" })
			.primaryKey()
			.generatedAlwaysAsIdentity(),
		kind: text("kind").notNull(),
		lastError: text("last_error"),
		lockedBy: text("locked_by"),
		lockedUntil: timestamp("locked_until", { withTimezone: true }),
		maxAttempts: integer("max_attempts").default(5).notNull(),
		payload: jsonb("payload")
			.$type<Record<string, unknown>>()
			.default({})
			.notNull(),
		runAt: timestamp("run_at", { withTimezone: true }).defaultNow().notNull(),
		status: jobStatus("status").default("queued").notNull(),
	},
	(table) => [
		check(
			"jobs_attempts_check",
			sql`${table.attempts} >= 0 and ${table.maxAttempts} > 0`
		),
		check(
			"jobs_lease_check",
			sql`(${table.status} = 'running') = (${table.lockedUntil} is not null)`
		),
		index("jobs_due_idx").on(table.status, table.runAt),
	]
);
