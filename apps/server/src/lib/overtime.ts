/**
 * Smart overtime billing. All amounts are integer dirhams (1 LYD = 1000), all times are
 * server timestamps (UTC). The client never supplies a time used for billing.
 */
import { charges } from "@360workspacenadine/db/schema/billing";
import {
	bookings,
	type OvertimeTerms,
} from "@360workspacenadine/db/schema/bookings";
import {
	overtimePolicies,
	overtimeSessions,
} from "@360workspacenadine/db/schema/overtime";
import { systemSettings } from "@360workspacenadine/db/schema/system";
import { and, desc, eq, isNull, or, sql } from "drizzle-orm";

import { type Executor, notify, type Transaction, writeAudit } from "./db";

const MINUTE_MS = 60_000;
const MINUTES_PER_HOUR = 60;

export interface OvertimeFigures {
	billableMinutes: number;
	elapsedMinutes: number;
	estimatedAmountDirham: number;
}

function roundDirham(value: number, mode: OvertimeTerms["rounding"]) {
	if (mode === "up") {
		return Math.ceil(value);
	}
	if (mode === "down") {
		return Math.floor(value);
	}
	return Math.floor(value + 0.5);
}

/**
 * Minutes after `billingStartsAt` are counted in whole units (a started unit counts), then
 * priced at the hourly rate. Example: 25 minutes at 12 000 dirhams/hour, unit 1 → 5 000.
 */
export function computeOvertime(
	terms: OvertimeTerms,
	scheduledEndAt: Date,
	billingStartsAt: Date,
	at: Date
): OvertimeFigures {
	const elapsedMinutes = Math.max(
		0,
		Math.floor((at.getTime() - scheduledEndAt.getTime()) / MINUTE_MS)
	);
	const billableMs = Math.max(0, at.getTime() - billingStartsAt.getTime());
	const units = Math.ceil(billableMs / (terms.unitMinutes * MINUTE_MS));
	const billableMinutes = units * terms.unitMinutes;
	const raw = (billableMinutes * terms.rateDirhamPerHour) / MINUTES_PER_HOUR;
	return {
		billableMinutes,
		elapsedMinutes,
		estimatedAmountDirham: roundDirham(raw, terms.rounding),
	};
}

/**
 * The instant automatic billing must stop: the first cap reached (minutes after billing
 * starts, or the amount). Null when no cap would be reached by `at`.
 */
export function capInstant(
	terms: OvertimeTerms,
	billingStartsAt: Date,
	at: Date
): Date | null {
	const candidates: number[] = [];
	const capMinutes = terms.autoChargeCapMinutes ?? null;
	if (capMinutes !== null) {
		candidates.push(billingStartsAt.getTime() + capMinutes * MINUTE_MS);
	}
	const capDirham = terms.autoChargeCapDirham;
	if (capDirham !== null) {
		// Earliest instant whose (unit-rounded) amount reaches the money cap.
		const perUnit =
			(terms.unitMinutes * terms.rateDirhamPerHour) / MINUTES_PER_HOUR;
		const units = Math.max(1, Math.ceil(capDirham / perUnit));
		candidates.push(
			billingStartsAt.getTime() +
				((units - 1) * terms.unitMinutes * MINUTE_MS + 1)
		);
	}
	const first = Math.min(...candidates);
	return Number.isFinite(first) && first <= at.getTime()
		? new Date(first)
		: null;
}

/** Global switch (setting `overtime.enabled`, default on; without a policy nothing is billed). */
export async function overtimeEnabled(executor: Executor) {
	const [row] = await executor
		.select({ value: systemSettings.value })
		.from(systemSettings)
		.where(eq(systemSettings.key, "overtime.enabled"));
	return row?.value !== false;
}

/**
 * The tariff that applies to a booking: highest priority first, then the most specific
 * (plan + space type, plan, space type, global). Null when none is active.
 */
export async function resolveOvertimeTerms(
	executor: Executor,
	scope: { planId: string | null; spaceTypeId: string }
): Promise<OvertimeTerms | null> {
	if (!(await overtimeEnabled(executor))) {
		return null;
	}
	const [policy] = await executor
		.select()
		.from(overtimePolicies)
		.where(
			and(
				eq(overtimePolicies.isActive, true),
				or(
					isNull(overtimePolicies.spaceTypeId),
					eq(overtimePolicies.spaceTypeId, scope.spaceTypeId)
				),
				scope.planId
					? or(
							isNull(overtimePolicies.planId),
							eq(overtimePolicies.planId, scope.planId)
						)
					: isNull(overtimePolicies.planId)
			)
		)
		.orderBy(
			desc(overtimePolicies.priority),
			desc(
				sql`(${overtimePolicies.planId} is not null)::int * 2 + (${overtimePolicies.spaceTypeId} is not null)::int`
			),
			desc(overtimePolicies.updatedAt)
		)
		.limit(1);
	if (!policy) {
		return null;
	}
	return {
		autoChargeCapDirham: policy.autoChargeCapDirham,
		autoChargeCapMinutes: policy.autoChargeCapMinutes,
		graceMinutes: policy.graceMinutes,
		maxExtensionMinutes: policy.maxExtensionMinutes,
		noticeMinutes: policy.noticeMinutes,
		policyId: policy.id,
		rateDirhamPerHour: policy.rateDirhamPerHour,
		rounding: policy.rounding,
		unitMinutes: policy.unitMinutes,
	};
}

type BookingRow = typeof bookings.$inferSelect;

/** One `reception_alert` per active admin and receptionist, deduplicated by `key`. */
export async function alertReception(
	tx: Executor,
	key: string,
	data: Record<string, unknown>
) {
	await tx.execute(sql`
		insert into notifications (user_id, type, data, dedupe_key)
		select u.id, 'reception_alert', ${JSON.stringify(data)}::jsonb, ${key} || ':' || u.id
		from "user" u
		where u.role in ('admin', 'receptionist') and u.banned = false
		on conflict (dedupe_key) do nothing`);
}
type SessionRow = typeof overtimeSessions.$inferSelect;

/** Creates the session of a checked-in booking past its original end (idempotent). */
export async function ensureOvertimeSession(
	tx: Transaction,
	booking: BookingRow
): Promise<SessionRow | null> {
	const terms = booking.overtimeTerms;
	if (!terms) {
		return null;
	}
	const scheduledEndAt = booking.originalEndsAt ?? booking.endsAt;
	await tx
		.insert(overtimeSessions)
		.values({
			billingStartsAt: new Date(
				scheduledEndAt.getTime() + terms.graceMinutes * MINUTE_MS
			),
			bookingId: booking.id,
			guestId: booking.guestId,
			scheduledEndAt,
			startedAt: scheduledEndAt,
			terms,
			userId: booking.userId,
		})
		.onConflictDoNothing();
	const [session] = await tx
		.select()
		.from(overtimeSessions)
		.where(eq(overtimeSessions.bookingId, booking.id));
	return session ?? null;
}

export type EndReason = "exit" | "vacated" | "staff" | "cap";

/**
 * Stops billing once: freezes minutes and amount at `endedAt` (server or approved time),
 * creates the receivable (exactly once, unique per session) and notifies the person.
 */
export async function closeOvertime(
	tx: Transaction,
	booking: BookingRow,
	endedAt: Date,
	reason: EndReason,
	actorId: string | null
) {
	const scheduledEndAt = booking.originalEndsAt ?? booking.endsAt;
	if (!booking.overtimeTerms || endedAt <= scheduledEndAt) {
		return null;
	}
	const session = await ensureOvertimeSession(tx, booking);
	if (session?.status !== "running") {
		return null;
	}
	const capAt = capInstant(session.terms, session.billingStartsAt, endedAt);
	const capped = capAt !== null;
	// Automatic billing stops at the first cap; the occupancy itself is not ended here.
	const billedUntil = capAt ?? endedAt;
	const figures = computeOvertime(
		session.terms,
		session.scheduledEndAt,
		session.billingStartsAt,
		billedUntil
	);
	const cap = session.terms.autoChargeCapDirham;
	const amount =
		cap === null
			? figures.estimatedAmountDirham
			: Math.min(cap, figures.estimatedAmountDirham);
	const [closed] = await tx
		.update(overtimeSessions)
		.set({
			amountDirham: amount,
			billableMinutes: figures.billableMinutes,
			endedAt: billedUntil,
			endedBy: actorId,
			endReason: capped ? "cap" : reason,
			status: capped ? "review" : "closed",
		})
		.where(
			and(
				eq(overtimeSessions.id, session.id),
				eq(overtimeSessions.status, "running")
			)
		)
		.returning();
	if (!closed) {
		return null;
	}
	// Created even at 0 (within grace) so that later corrections compensate against it.
	await tx
		.insert(charges)
		.values({
			amountDirham: amount,
			bookingId: booking.id,
			createdBy: actorId,
			description: `Overtime ${figures.billableMinutes} min`,
			guestId: booking.guestId,
			kind: "overtime",
			overtimeSessionId: closed.id,
			requiresReview: capped,
			userId: booking.userId,
		})
		.onConflictDoNothing();
	if (booking.userId) {
		await notify(tx, booking.userId, "overtime_ended", {
			amountDirham: amount,
			billableMinutes: figures.billableMinutes,
			bookingId: booking.id,
			endedAt: billedUntil,
			review: capped,
		});
	}
	if (capped) {
		await alertReception(tx, `overtime_cap:${closed.id}`, {
			bookingId: booking.id,
			guestId: booking.guestId,
			kind: "overtime_cap_reached",
			sessionId: closed.id,
			userId: booking.userId,
		});
	}
	await writeAudit(tx, {
		action: "overtime.close",
		actorId,
		data: {
			amount,
			minutes: figures.billableMinutes,
			reason: closed.endReason,
		},
		entityId: closed.id,
		entityType: "overtime_session",
	});
	return closed;
}

/**
 * The person left the space at `at`: completes their checked-in bookings (space-level
 * check-out) and stops overtime at that moment. Used by exits, check-outs and offline sync.
 */
export async function leaveSpaces(
	tx: Transaction,
	owner: { guestId?: string | null; userId?: string | null },
	at: Date,
	reason: EndReason,
	actorId: string | null,
	onlyBookingId?: string
) {
	const rows = await tx
		.select()
		.from(bookings)
		.where(
			and(
				eq(bookings.status, "checked_in"),
				owner.userId
					? eq(bookings.userId, owner.userId)
					: eq(bookings.guestId, owner.guestId ?? ""),
				onlyBookingId ? eq(bookings.id, onlyBookingId) : undefined
			)
		)
		.for("update");
	const closed: SessionRow[] = [];
	for (const booking of rows) {
		// biome-ignore lint/performance/noAwaitInLoops: one person holds few bookings; same transaction.
		const session = await closeOvertime(tx, booking, at, reason, actorId);
		if (session) {
			closed.push(session);
		}
		const checkedOutAt =
			booking.checkedInAt && at < booking.checkedInAt
				? booking.checkedInAt
				: at;
		await tx
			.update(bookings)
			.set({ checkedOutAt, status: "completed" })
			.where(eq(bookings.id, booking.id));
	}
	return { bookings: rows.length, sessions: closed };
}
