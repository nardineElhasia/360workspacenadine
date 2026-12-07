/**
 * Scheduled business operations. Every handler is idempotent: running it twice
 * (job retry, crash after commit, two workers) never repeats its business effect,
 * because each effect is guarded by a unique key (notifications.dedupe_key,
 * credit_ledger.idempotency_key) or by a status condition in the same statement.
 * Instants are stored and compared in UTC; local dates use the `timezone` setting.
 */
import type { Database } from "@360workspacenadine/db";
import { bookings } from "@360workspacenadine/db/schema/bookings";
import { overtimeSessions } from "@360workspacenadine/db/schema/overtime";
import { and, eq, sql } from "drizzle-orm";

import { withTransaction } from "../lib/db";
import { closeOvertime, computeOvertime } from "../lib/overtime";
import { setting } from "../lib/settings";

export type JobHandler = (db: Database) => Promise<void>;

export const readSetting = <T>(db: Database, key: string, fallback: T) =>
	setting(db, key, fallback);

/**
 * Advance notice before the end of a booking in use: the minutes come from the booking's
 * frozen overtime terms (fallback: `booking.expiryAlertMinutes`). Sent once per approved end
 * time (the key includes `ends_at`, so an extension or reschedule earns a new notice) with the
 * tariff and whether the next slot is free to extend into.
 */
export const warnExpiringBookings: JobHandler = async (db) => {
	const minutes = await readSetting(db, "booking.expiryAlertMinutes", 15);
	await db.execute(sql`
		insert into notifications (user_id, type, data, dedupe_key)
		select b.user_id, 'booking_expiring',
		       jsonb_build_object(
		         'bookingId', b.id, 'endsAt', b.ends_at,
		         'overtime', b.overtime_terms is not null,
		         'rateDirhamPerHour', b.overtime_terms -> 'rateDirhamPerHour',
		         'unitMinutes', b.overtime_terms -> 'unitMinutes',
		         'graceMinutes', b.overtime_terms -> 'graceMinutes',
		         'extendable', b.overtime_terms is not null and space_peak_occupancy(
		           b.space_id, b.ends_at, b.ends_at + make_interval(mins => coalesce(t.slot_minutes, 15)), b.id
		         ) < s.capacity),
		       'booking_expiring:' || b.id || ':' || extract(epoch from b.ends_at)::bigint
		from bookings b
		join spaces s on s.id = b.space_id
		join space_types t on t.id = b.space_type_id
		where b.status = 'checked_in' and b.user_id is not null
		  and b.ends_at > now()
		  and b.ends_at <= now() + make_interval(mins => coalesce((b.overtime_terms ->> 'noticeMinutes')::int, ${minutes}))
		on conflict (dedupe_key) do nothing`);
};

/**
 * No-shows: slot bookings after start + grace, daily bookings once the day has ended (a
 * daily desk may be used any time that day), credit forfeited. Checked-in bookings past
 * their end expire unless an overtime tariff applies; those stay in use and are billed.
 */
export const closeBookings: JobHandler = async (db) => {
	const graceMinutes = await readSetting(db, "booking.noShowGraceMinutes", 15);
	await db.transaction(async (tx) => {
		await tx.execute(sql`
			update bookings b set status = 'no_show', updated_at = now()
			from space_types t
			where t.id = b.space_type_id and b.status = 'confirmed'
			  and case when t.booking_mode = 'daily' then b.ends_at <= now()
			           else b.starts_at + make_interval(mins => ${graceMinutes}) <= now() end`);
		await tx.execute(sql`
			with expired as (
				update bookings set status = 'expired', updated_at = now()
				where status = 'checked_in' and ends_at <= now() and overtime_terms is null
				returning id, user_id, ends_at
			)
			insert into notifications (user_id, type, data, dedupe_key)
			select user_id, 'booking_expired', jsonb_build_object('bookingId', id, 'endsAt', ends_at),
			       'booking_expired:' || id
			from expired where user_id is not null
			on conflict (dedupe_key) do nothing`);
	});
};

/**
 * Opens the overtime session of each booking still in use after its original end (once per
 * booking, unique index) and tells the person that billing started, with the tariff.
 */
export const startOvertime: JobHandler = async (db) => {
	await db.transaction(async (tx) => {
		await tx.execute(sql`
			with started as (
				insert into overtime_sessions
					(booking_id, user_id, guest_id, scheduled_end_at, billing_starts_at, started_at, terms)
				select b.id, b.user_id, b.guest_id, coalesce(b.original_ends_at, b.ends_at),
				       coalesce(b.original_ends_at, b.ends_at)
				         + make_interval(mins => (b.overtime_terms ->> 'graceMinutes')::int),
				       coalesce(b.original_ends_at, b.ends_at), b.overtime_terms
				from bookings b
				where b.status = 'checked_in' and b.overtime_terms is not null
				  and coalesce(b.original_ends_at, b.ends_at) <= now()
				on conflict (booking_id) do nothing
				returning id, booking_id, user_id, billing_starts_at, terms
			)
			insert into notifications (user_id, type, data, dedupe_key)
			select user_id, 'overtime_started',
			       jsonb_build_object('bookingId', booking_id, 'sessionId', id,
			         'billingStartsAt', billing_starts_at,
			         'rateDirhamPerHour', terms -> 'rateDirhamPerHour',
			         'unitMinutes', terms -> 'unitMinutes'),
			       'overtime_started:' || booking_id
			from started where user_id is not null
			on conflict (dedupe_key) do nothing`);
	});
};

/**
 * Watches running sessions. Past the reserved end while the space is needed by someone
 * else: marks the overstay unauthorized (once), asks the person to vacate and alerts
 * reception. At the auto-charge cap: stops billing and sends the charge to review.
 */
export const watchOvertime: JobHandler = async (db) => {
	await db.execute(sql`
		with flagged as (
			update overtime_sessions o set unauthorized_since = now()
			from bookings b join spaces s on s.id = b.space_id
			where o.booking_id = b.id and o.status = 'running' and o.unauthorized_since is null
			  and b.status = 'checked_in' and b.ends_at <= now()
			  and space_peak_occupancy(b.space_id, now(), now() + interval '1 minute', b.id) >= s.capacity
			returning o.id, o.booking_id, o.user_id, o.guest_id, b.space_id
		), to_person as (
			insert into notifications (user_id, type, data, dedupe_key)
			select user_id, 'overtime_vacate', jsonb_build_object('bookingId', booking_id, 'spaceId', space_id),
			       'overtime_vacate:' || booking_id
			from flagged where user_id is not null
			on conflict (dedupe_key) do nothing
		)
		insert into notifications (user_id, type, data, dedupe_key)
		select u.id, 'reception_alert',
		       jsonb_build_object('kind', 'unauthorized_overstay', 'bookingId', f.booking_id,
		         'sessionId', f.id, 'spaceId', f.space_id, 'userId', f.user_id, 'guestId', f.guest_id),
		       'overstay:' || f.id || ':' || u.id
		from flagged f cross join "user" u
		where u.role in ('admin', 'receptionist') and coalesce(u.banned, false) = false
		on conflict (dedupe_key) do nothing`);
	const running = await db
		.select({ booking: bookings, session: overtimeSessions })
		.from(overtimeSessions)
		.innerJoin(bookings, eq(bookings.id, overtimeSessions.bookingId))
		.where(
			and(
				eq(overtimeSessions.status, "running"),
				sql`(${overtimeSessions.terms} ->> 'autoChargeCapDirham') is not null`
			)
		);
	const now = new Date();
	for (const { booking, session } of running) {
		const cap = session.terms.autoChargeCapDirham;
		const { estimatedAmountDirham } = computeOvertime(
			session.terms,
			session.scheduledEndAt,
			session.billingStartsAt,
			now
		);
		if (cap !== null && estimatedAmountDirham >= cap) {
			// biome-ignore lint/performance/noAwaitInLoops: each capped session closes in its own transaction.
			await withTransaction(db, (tx) =>
				closeOvertime(tx, booking, now, "cap", null)
			);
		}
	}
};

/**
 * Expires subscriptions whose period ended: carries unused credit into an existing
 * renewal according to the rollover policy frozen in the plan snapshot, then writes
 * an expiration entry for whatever is left, then marks the subscription expired.
 */
export const expireSubscriptions: JobHandler = async (db) => {
	await db.transaction(async (tx) => {
		await tx.execute(sql`
			create temporary table due_subscriptions on commit drop as
			select id, user_id, plan_snapshot from subscriptions
			where status in ('active', 'suspended') and ends_at <= now()
			order by id
			for update`);
		await tx.execute(sql`
			with balances as (
				select l.subscription_id, l.credit_type, sum(l.delta)::int as balance
				from credit_ledger l join due_subscriptions d on d.id = l.subscription_id
				group by 1, 2 having sum(l.delta) > 0
			), policy as (
				select d.id, c ->> 'creditType' as credit_type,
				       coalesce(c ->> 'rollover', 'none') as rollover,
				       (c ->> 'rolloverMax')::int as rollover_max,
				       (c ->> 'rolloverValidDays')::int as valid_days
				from due_subscriptions d,
				     jsonb_array_elements(coalesce(d.plan_snapshot -> 'credits', '[]'::jsonb)) c
			), successor as (
				select s.id, s.renewed_from_id, s.starts_at from subscriptions s
				join due_subscriptions d on d.id = s.renewed_from_id
				where s.status in ('pending_payment', 'active')
			)
			insert into credit_ledger (subscription_id, credit_type, delta, reason, idempotency_key, expires_at, note)
			select n.id, b.credit_type,
			       case when p.rollover = 'full' then b.balance else least(b.balance, p.rollover_max) end,
			       'rollover', 'rollover:' || b.subscription_id || ':' || b.credit_type,
			       case when p.valid_days is not null then n.starts_at + make_interval(days => p.valid_days) end,
			       'carried over from ' || b.subscription_id
			from balances b
			join policy p on p.id = b.subscription_id and p.credit_type = b.credit_type::text
			join successor n on n.renewed_from_id = b.subscription_id
			where p.rollover <> 'none'
			on conflict (idempotency_key) do nothing`);
		await tx.execute(sql`
			insert into credit_ledger (subscription_id, credit_type, delta, reason, idempotency_key, note)
			select l.subscription_id, l.credit_type, -sum(l.delta)::int, 'expiration',
			       'expire:' || l.subscription_id || ':' || l.credit_type, 'subscription ended'
			from credit_ledger l join due_subscriptions d on d.id = l.subscription_id
			group by l.subscription_id, l.credit_type having sum(l.delta) > 0
			on conflict (idempotency_key) do nothing`);
		await tx.execute(sql`
			with expired as (
				update subscriptions s set status = 'expired', updated_at = now()
				from due_subscriptions d where s.id = d.id
				returning s.id, s.user_id, s.ends_at
			)
			insert into notifications (user_id, type, data, dedupe_key)
			select user_id, 'subscription_expired',
			       jsonb_build_object('subscriptionId', id, 'endsAt', ends_at),
			       'subscription_expired:' || id
			from expired
			on conflict (dedupe_key) do nothing`);
	});
};

/**
 * Expires carried-over credit at its deadline. Credit is consumed oldest-first, so
 * the part of a rollover lot still unused is max(0, lot - consumed since), capped by the balance.
 */
export const expireRolloverCredits: JobHandler = async (db) => {
	await db.execute(sql`
		insert into credit_ledger (subscription_id, credit_type, delta, reason, idempotency_key, note)
		select r.subscription_id, r.credit_type,
		       -least(bal.balance, greatest(0, r.delta - used.consumed))::int, 'expiration',
		       'expire-rollover:' || r.id, 'carried-over credit lapsed'
		from credit_ledger r
		cross join lateral (
			select sum(x.delta) as balance from credit_ledger x
			where x.subscription_id = r.subscription_id and x.credit_type = r.credit_type
		) bal
		cross join lateral (
			select coalesce(-sum(u.delta), 0) as consumed from credit_ledger u
			where u.subscription_id = r.subscription_id and u.credit_type = r.credit_type
			  and u.reason in ('usage', 'reversal')
		) used
		where r.reason = 'rollover' and r.expires_at <= now()
		  and least(bal.balance, greatest(0, r.delta - used.consumed)) > 0
		on conflict (idempotency_key) do nothing`);
};

/**
 * Monthly credits of plans longer than one cycle: one `renewal` entry per completed
 * cycle (`subscription.creditCycleDays`, default 30) inside the period. Missed cycles
 * (e.g. while suspended) are caught up; the key makes each cycle exactly-once.
 */
export const grantCreditCycles: JobHandler = async (db) => {
	const cycleDays = await readSetting(db, "subscription.creditCycleDays", 30);
	await db.execute(sql`
		insert into credit_ledger (subscription_id, credit_type, delta, reason, idempotency_key, note)
		select s.id, (c ->> 'creditType')::credit_type, (c ->> 'amount')::int, 'renewal',
		       'renewal:' || s.id || ':' || (c ->> 'creditType') || ':' || n,
		       'credit cycle ' || (n + 1)
		from subscriptions s
		cross join jsonb_array_elements(coalesce(s.plan_snapshot -> 'credits', '[]'::jsonb)) c
		cross join generate_series(
			1, floor(extract(epoch from (now() - s.starts_at)) / (${cycleDays} * 86400))::int
		) n
		where s.status = 'active' and s.starts_at <= now() and s.ends_at > now()
		  and c ->> 'renewal' = 'monthly'
		  and s.starts_at + make_interval(days => ${cycleDays} * n) < s.ends_at
		on conflict (idempotency_key) do nothing`);
};

/** Unpaid subscriptions whose period has ended are cancelled (they never started). */
export const cancelUnpaidSubscriptions: JobHandler = async (db) => {
	await db.execute(sql`
		with cancelled as (
			update subscriptions set status = 'cancelled', cancelled_at = now(), updated_at = now()
			where status = 'pending_payment' and ends_at <= now()
			returning id
		)
		insert into audit_logs (action, entity_type, entity_id, data)
		select 'subscription.cancel', 'subscription', id::text, '{"reason": "unpaid at period end"}'::jsonb
		from cancelled`);
};

/** Reminds active subscribers whose period ends soon and who have no renewal yet. */
export const remindRenewals: JobHandler = async (db) => {
	const days = await readSetting(db, "subscription.renewalReminderDays", 3);
	await db.execute(sql`
		insert into notifications (user_id, type, data, dedupe_key)
		select s.user_id, 'subscription_expiring',
		       jsonb_build_object('subscriptionId', s.id, 'endsAt', s.ends_at),
		       'subscription_expiring:' || s.id
		from subscriptions s
		where s.status = 'active' and s.ends_at > now()
		  and s.ends_at <= now() + make_interval(days => ${days})
		  and not exists (
			select 1 from subscriptions r
			where r.renewed_from_id = s.id and r.status in ('pending_payment', 'active')
		  )
		on conflict (dedupe_key) do nothing`);
};

/** Deletes QR tokens past the retention window (access events keep their own history). */
export const cleanupQrTokens: JobHandler = async (db) => {
	const days = await readSetting(db, "retention.qrTokenDays", 7);
	await db.execute(sql`
		delete from qr_tokens where expires_at < now() - make_interval(days => ${days})`);
};

export const HANDLERS: Record<string, JobHandler[]> = {
	"daily.qr-cleanup": [cleanupQrTokens],
	"daily.renewal-reminders": [remindRenewals],
	"sweep.bookings": [
		warnExpiringBookings,
		closeBookings,
		startOvertime,
		watchOvertime,
	],
	"sweep.subscriptions": [
		expireSubscriptions,
		expireRolloverCredits,
		grantCreditCycles,
		cancelUnpaidSubscriptions,
	],
};
