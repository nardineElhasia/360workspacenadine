/**
 * Guest data retention and anonymization (admin-set `retention.guestInactiveMonths`).
 * Anonymization clears the personal fields in place (irreversible, enforced by the database)
 * and keeps the row, so bookings, visits, charges and payments stay intact for accounting
 * and statistics. Guests with unpaid charges or an open financial dispute are retained with
 * their minimum data until settled, and are listed on every run for periodic review.
 */

import type { Database } from "@360workspacenadine/db";
import { guests } from "@360workspacenadine/db/schema/guests";
import { and, inArray, isNull, sql } from "drizzle-orm";
import type { Executor } from "../../lib/db";
import { withTransaction, writeAudit } from "../../lib/db";
import { setting } from "../../lib/settings";

export const ANONYMIZED_NAME = "Anonymized guest";

export interface PrivacyPlan {
	cutoff: Date;
	eligible: { guestId: string; lastActivityAt: Date }[];
	retained: {
		guestId: string;
		lastActivityAt: Date;
		outstandingDirham: number;
		reasons: string[];
	}[];
}

interface CandidateRow {
	guest_id: string;
	last_activity: Date | string;
	open_review: boolean;
	outstanding: number;
	pending_correction: boolean;
	pending_offline: boolean;
}

/** Guests inactive since the cutoff, split into anonymizable and retained (with reasons). */
export async function guestPrivacyPlan(
	executor: Executor,
	now = new Date()
): Promise<PrivacyPlan> {
	const months = await setting<number>(
		executor,
		"retention.guestInactiveMonths",
		24
	);
	const cutoff = new Date(now);
	cutoff.setUTCMonth(cutoff.getUTCMonth() - months);
	const result = await executor.execute<CandidateRow>(sql`
		with activity as (
			select g.id as guest_id, greatest(
				g.created_at, g.updated_at,
				(select max(b.ends_at) from bookings b where b.guest_id = g.id),
				(select max(coalesce(v.checked_out_at, v.checked_in_at)) from visits v where v.guest_id = g.id),
				(select max(c.created_at) from charges c where c.guest_id = g.id),
				(select max(p.created_at) from payments p join charges c on c.id = p.charge_id where c.guest_id = g.id)
			) as last_activity
			from guests g
			where g.anonymized_at is null
		)
		select a.guest_id, a.last_activity,
			coalesce((select sum(b.due - b.paid) from charges c cross join lateral charge_balance(c.id) b where c.guest_id = a.guest_id), 0)::int as outstanding,
			exists (select 1 from charges c where c.guest_id = a.guest_id and c.requires_review and c.approved_at is null) as open_review,
			exists (select 1 from offline_operations o where o.guest_id = a.guest_id and o.status = 'review') as pending_offline,
			exists (
				select 1 from attendance_corrections ac join bookings b on b.id = ac.booking_id
				where b.guest_id = a.guest_id and ac.financial_delta_dirham is not null
				  and not exists (select 1 from charge_adjustments ca where ca.idempotency_key = 'attendance_correction:' || ac.id)
			) as pending_correction
		from activity a
		where a.last_activity < ${cutoff.toISOString()}::timestamptz
		order by a.last_activity`);
	const plan: PrivacyPlan = { cutoff, eligible: [], retained: [] };
	for (const row of result.rows) {
		const reasons = [
			row.outstanding > 0 ? "unpaid_charges" : null,
			row.open_review ? "charge_under_review" : null,
			row.pending_offline ? "offline_operation_in_review" : null,
			row.pending_correction ? "financial_correction_pending" : null,
		].filter((reason): reason is string => reason !== null);
		const lastActivityAt = new Date(row.last_activity);
		if (reasons.length > 0) {
			plan.retained.push({
				guestId: row.guest_id,
				lastActivityAt,
				outstandingDirham: Number(row.outstanding),
				reasons,
			});
		} else {
			plan.eligible.push({ guestId: row.guest_id, lastActivityAt });
		}
	}
	return plan;
}

/**
 * Applies the plan (re-evaluated inside the transaction): clears name, phone, email and
 * notes of eligible guests. `dryRun` returns the plan without changing anything.
 */
export async function anonymizeGuests(
	db: Database,
	options: {
		actorId: string | null;
		dryRun: boolean;
		ipAddress?: string | null;
	}
) {
	if (options.dryRun) {
		return { anonymized: 0, dryRun: true, plan: await guestPrivacyPlan(db) };
	}
	return await withTransaction(db, async (tx) => {
		await tx.execute(sql`lock table guests in share row exclusive mode`);
		const plan = await guestPrivacyPlan(tx);
		const ids = plan.eligible.map((e) => e.guestId);
		if (ids.length > 0) {
			await tx
				.update(guests)
				.set({
					anonymizedAt: new Date(),
					email: null,
					fullName: ANONYMIZED_NAME,
					notes: null,
					phone: null,
				})
				.where(and(inArray(guests.id, ids), isNull(guests.anonymizedAt)));
		}
		await writeAudit(tx, {
			action: "privacy.guest_anonymization",
			actorId: options.actorId,
			// Ids and counts only: the audit log never receives the removed personal data.
			data: {
				anonymized: ids.length,
				cutoff: plan.cutoff,
				guestIds: ids,
				retained: plan.retained.map((r) => ({
					guestId: r.guestId,
					reasons: r.reasons,
				})),
			},
			entityType: "guest",
			ipAddress: options.ipAddress ?? null,
		});
		return { anonymized: ids.length, dryRun: false, plan };
	});
}
