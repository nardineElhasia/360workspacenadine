import { cpSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createDb, type Database } from "../src/index";
import { testDatabaseUrl } from "../src/testing";

/** Number of migrations that existed before the architecture-hardening migration. */
const PREVIOUS_MIGRATIONS = 5;
const MIGRATION_DIR = /^\d{14}_/;
const migrationsFolder = fileURLToPath(
	new URL("../src/migrations", import.meta.url)
);

let db: Database;
let previousFolder: string;
/** Columns of `plan_credits` and `bookings` before the upgrade (Day 09: "a later migration adds a column"). */
let columnsBefore: string[] = [];

const migrationNames = () =>
	readdirSync(migrationsFolder)
		.filter((name) => MIGRATION_DIR.test(name))
		.sort();

const rows = async <T>(query: ReturnType<typeof sql>) =>
	((await db.execute(query)) as unknown as { rows: T[] }).rows;

beforeAll(async () => {
	db = createDb({
		DATABASE_URL: testDatabaseUrl("workspace360_migration_test"),
	});
	await db.execute(sql`drop schema if exists public cascade`);
	await db.execute(sql`drop schema if exists drizzle cascade`);
	await db.execute(sql`create schema public`);

	previousFolder = mkdtempSync(join(tmpdir(), "previous-migrations-"));
	const previous = migrationNames().slice(0, PREVIOUS_MIGRATIONS);
	for (const name of previous) {
		cpSync(join(migrationsFolder, name), join(previousFolder, name), {
			recursive: true,
		});
	}
	await migrate(db, { migrationsFolder: previousFolder });

	// Data shaped like the previous schema (no guests, devices or locations yet).
	await db.execute(sql`
		insert into "user" (id, name, email, phone, role, approval_status)
		values ('legacy-user', 'Legacy', 'legacy@example.test', '+218911111111', 'subscriber', 'approved'),
		       ('legacy-staff', 'Staff', 'staff@example.test', '+218922222222', 'receptionist', 'approved')`);
	await db.execute(sql`
		insert into plans (id, code, name_ar, name_en, billing_unit, duration_days, price_dirham)
		values ('00000000-0000-0000-0000-0000000000a1', 'legacy', 'قديمة', 'Legacy', 'month', 30, 500000)`);
	await db.execute(sql`
		insert into plan_credits (plan_id, credit_type, amount)
		values ('00000000-0000-0000-0000-0000000000a1', 'meeting_minutes', 300)`);
	await db.execute(sql`
		insert into space_types (id, code, name_ar, name_en, booking_mode, slot_minutes)
		values ('00000000-0000-0000-0000-0000000000b1', 'room', 'قاعة', 'Room', 'slot', 30)`);
	await db.execute(sql`
		insert into spaces (id, code, name_ar, name_en, space_type_id, capacity)
		values ('00000000-0000-0000-0000-0000000000c1', 'R1', 'ق١', 'R1', '00000000-0000-0000-0000-0000000000b1', 2)`);
	await db.execute(sql`
		insert into subscriptions (id, user_id, plan_id, plan_snapshot, price_dirham, starts_at, ends_at, status)
		values ('00000000-0000-0000-0000-0000000000d1', 'legacy-user', '00000000-0000-0000-0000-0000000000a1',
		        '{"code":"legacy"}', 500000, '2031-01-01Z', '2031-01-31Z', 'active')`);
	await db.execute(sql`
		insert into payments (subscription_id, amount_dirham, method, received_by)
		values ('00000000-0000-0000-0000-0000000000d1', 500000, 'cash', 'legacy-staff')`);
	await db.execute(sql`
		insert into bookings (id, user_id, space_id, subscription_id, starts_at, ends_at)
		values ('00000000-0000-0000-0000-0000000000e1', 'legacy-user', '00000000-0000-0000-0000-0000000000c1',
		        '00000000-0000-0000-0000-0000000000d1', '2031-01-05T09:00Z', '2031-01-05T10:00Z')`);
	await db.execute(sql`
		insert into credit_ledger (subscription_id, credit_type, delta, reason) values
		('00000000-0000-0000-0000-0000000000d1', 'meeting_minutes', 300, 'grant')`);
	await db.execute(sql`
		insert into credit_ledger (subscription_id, booking_id, credit_type, delta, reason) values
		('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000e1', 'meeting_minutes', -60, 'usage')`);
	await db.execute(sql`
		insert into visits (user_id, booking_id, check_in_method)
		values ('legacy-user', '00000000-0000-0000-0000-0000000000e1', 'manual')`);
	await db.execute(sql`
		insert into qr_tokens (user_id, token_hash, expires_at)
		values ('legacy-user', 'legacy-hash', now() + interval '1 hour')`);

	columnsBefore = (
		await rows<{ name: string }>(sql`
			select table_name || '.' || column_name as name from information_schema.columns
			where table_schema = 'public' and table_name in ('plan_credits', 'bookings')`)
	).map((row) => row.name);

	await migrate(db, { migrationsFolder });
});

afterAll(async () => {
	rmSync(previousFolder, { force: true, recursive: true });
	await db?.$client.end();
});

describe("upgrade from the previous schema", () => {
	it("applies every migration", async () => {
		const [row] = await rows<{ n: number }>(
			sql`select count(*)::int as n from drizzle.__drizzle_migrations`
		);
		expect(row?.n).toBe(migrationNames().length);
	});

	it("preserves existing business data", async () => {
		const [counts] = await rows<Record<string, number>>(sql`
			select (select count(*)::int from "user") as users,
			       (select count(*)::int from subscriptions) as subscriptions,
			       (select count(*)::int from payments where subscription_id is not null) as payments,
			       (select count(*)::int from bookings where user_id = 'legacy-user' and guest_id is null) as bookings,
			       (select coalesce(sum(delta), 0)::int from credit_ledger) as balance,
			       (select count(*)::int from visits where user_id = 'legacy-user') as visits,
			       (select count(*)::int from plan_credits where rollover = 'none') as no_rollover`);
		expect(counts).toEqual({
			balance: 240,
			bookings: 1,
			no_rollover: 1,
			payments: 1,
			subscriptions: 1,
			users: 2,
			visits: 1,
		});
	});

	it("adds new columns to tables that already hold data, keeping each row", async () => {
		expect(columnsBefore).toContain("plan_credits.amount");
		expect(columnsBefore).not.toContain("plan_credits.rollover");
		const [credit] = await rows<{ amount: number; rollover: string }>(sql`
			select amount, rollover::text from plan_credits
			where plan_id = '00000000-0000-0000-0000-0000000000a1'`);
		// Old row kept as it was; the new NOT NULL column takes its default.
		expect(credit).toEqual({ amount: 300, rollover: "none" });
		const [booking] = await rows<{ starts_at: Date }>(sql`
			select starts_at from bookings where id = '00000000-0000-0000-0000-0000000000e1'`);
		expect(new Date(booking?.starts_at ?? 0).toISOString()).toBe(
			"2031-01-05T09:00:00.000Z"
		);
	});

	it("invalidates only the unbound legacy QR credentials", async () => {
		const [row] = await rows<{ n: number }>(
			sql`select count(*)::int as n from qr_tokens`
		);
		expect(row?.n).toBe(0);
	});

	it("creates the new constraints, triggers and indexes", async () => {
		const constraints = await rows<{ conname: string }>(sql`
			select conname from pg_constraint where connamespace = 'public'::regnamespace and conname in (
				'bookings_one_owner_check', 'bookings_no_guest_overlap', 'visits_one_owner_check',
				'payments_one_target_check', 'qr_tokens_subscriber_device_fkey', 'plan_credits_rollover_check',
				'access_events_owner_check', 'jobs_lease_check', 'locations_parent_check')`);
		expect(constraints).toHaveLength(9);
		const triggers = await rows<{ tgname: string }>(sql`
			select tgname from pg_trigger where not tgisinternal and tgname in (
				'spaces_capacity_change_guard', 'bookings_transition_guard', 'subscriptions_transition_guard',
				'visits_transition_guard', 'credit_ledger_entry_guard', 'subscriber_devices_rules',
				'qr_tokens_rules', 'access_events_append_only')`);
		expect(triggers).toHaveLength(8);
	});
});
