/**
 * Closing-time review of open visits and the guest privacy run. Both are idempotent: visit
 * flags are set once and notifications carry dedupe keys, so restarts never repeat them.
 */
import type { Database } from "@360workspacenadine/db";
import { visits } from "@360workspacenadine/db/schema/access";
import { locations } from "@360workspacenadine/db/schema/locations";
import { and, eq, isNull, sql } from "drizzle-orm";

import { notify, withTransaction } from "../lib/db";
import { alertReception } from "../lib/overtime";
import { setting } from "../lib/settings";
import { businessClock, localDate, localToUtc, minutesOf } from "../lib/time";
import { anonymizeGuests } from "../modules/privacy/service";

interface Hours {
	end: string;
	start: string;
}

/**
 * Closing instant of the business day a visit started on: per-location hours
 * (`openingHours.byLocation`, nearest ancestor wins) or the default; on a closed date
 * (`closedDates`) the place is closed all day, so the visit is reviewed at once.
 */
async function closingFor(db: Database) {
	const clock = await businessClock(db);
	const byLocation = await setting<Record<string, Hours>>(
		db,
		"openingHours.byLocation",
		{}
	);
	const closedDates = new Set(await setting<string[]>(db, "closedDates", []));
	const parents = new Map(
		(
			await db
				.select({ id: locations.id, parentId: locations.parentId })
				.from(locations)
		).map((l) => [l.id, l.parentId])
	);
	return (checkedInAt: Date, locationId: string | null) => {
		const date = localDate(checkedInAt, clock.timeZone);
		if (closedDates.has(date)) {
			return checkedInAt;
		}
		let id = locationId;
		let hours: Hours | undefined;
		while (id && !hours) {
			hours = byLocation[id];
			id = parents.get(id) ?? null;
		}
		const closeMinutes = hours ? minutesOf(hours.end) : clock.closeMinutes;
		return localToUtc(date, closeMinutes, clock.timeZone);
	};
}

/**
 * Visits still open after closing: flag for review (never a fake exit), tell the person and
 * reception once. Automatic overtime keeps running until its cap; staff then record the
 * approved departure through an attendance correction.
 */
export async function flagOpenVisitsAfterClose(db: Database) {
	const open = await db
		.select()
		.from(visits)
		.where(and(isNull(visits.checkedOutAt), isNull(visits.reviewFlaggedAt)));
	if (open.length === 0) {
		return;
	}
	const closesAt = await closingFor(db);
	const now = new Date();
	for (const visit of open) {
		if (closesAt(visit.checkedInAt, visit.locationId) > now) {
			continue;
		}
		// biome-ignore lint/performance/noAwaitInLoops: few open visits; one transaction each.
		await withTransaction(db, async (tx) => {
			const [flagged] = await tx
				.update(visits)
				.set({ reviewFlaggedAt: now })
				.where(
					and(
						eq(visits.id, visit.id),
						isNull(visits.reviewFlaggedAt),
						isNull(visits.checkedOutAt)
					)
				)
				.returning({ id: visits.id });
			if (!flagged) {
				return;
			}
			if (visit.userId) {
				await notify(
					tx,
					visit.userId,
					"visit_open_after_close",
					{ checkedInAt: visit.checkedInAt, visitId: visit.id },
					`visit_open_after_close:${visit.id}`
				);
			}
			await alertReception(tx, `open_visit:${visit.id}`, {
				guestId: visit.guestId,
				kind: "visit_open_after_close",
				userId: visit.userId,
				visitId: visit.id,
			});
		});
	}
}

/**
 * Daily privacy run. Mode `retention.guestAnonymization`: `off`, `dry_run` (default: report
 * to administrators only) or `apply` (anonymize eligible guests).
 */
export async function guestPrivacyRun(db: Database) {
	const mode = await setting<string>(
		db,
		"retention.guestAnonymization",
		"dry_run"
	);
	if (mode === "off") {
		return;
	}
	const result = await anonymizeGuests(db, {
		actorId: null,
		dryRun: mode !== "apply",
	});
	const today = new Date().toISOString().slice(0, 10);
	await db.execute(sql`
		insert into notifications (user_id, type, data, dedupe_key)
		select u.id, 'reception_alert',
		       ${JSON.stringify({
							anonymized: result.anonymized,
							dryRun: result.dryRun,
							eligible: result.plan.eligible.length,
							kind: "guest_privacy_report",
							retained: result.plan.retained.length,
						})}::jsonb,
		       'guest_privacy:' || ${today} || ':' || u.id
		from "user" u where u.role = 'admin' and u.banned = false
		on conflict (dedupe_key) do nothing`);
}
