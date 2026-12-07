/**
 * Attendance corrections (separate permissions for entry and exit times, reason required,
 * old and new values kept, append-only) and offline synchronisation of reception devices.
 */
import { visits } from "@360workspacenadine/db/schema/access";
import {
	attendanceCorrections,
	offlineOperations,
} from "@360workspacenadine/db/schema/attendance";
import {
	chargeAdjustments,
	charges,
} from "@360workspacenadine/db/schema/billing";
import { bookings } from "@360workspacenadine/db/schema/bookings";
import { overtimeSessions } from "@360workspacenadine/db/schema/overtime";
import { and, asc, desc, eq, gt, isNull, lte, or, sql } from "drizzle-orm";

import type { AppDeps } from "../../context";
import {
	type Executor,
	type Transaction,
	withTransaction,
	writeAudit,
} from "../../lib/db";
import { AppError, notFound } from "../../lib/errors";
import { financialForbidden, type StaffPermission } from "../../lib/financial";
import { computeOvertime } from "../../lib/overtime";
import { setting } from "../../lib/settings";
import {
	defaultReceptionPoint,
	enter,
	exit,
	lockOwner,
	type Owner,
	openVisit,
} from "../access/service";

export interface StaffActor {
	id: string;
	ipAddress: string | null;
	permissions: ReadonlySet<StaffPermission>;
}

export type CorrectionField = "checked_in_at" | "checked_out_at";

export interface CorrectionInput {
	field: CorrectionField;
	reason: string;
	target: "visit" | "booking";
	targetId: string;
	value: Date;
}

const FIELD_PERMISSION: Record<CorrectionField, StaffPermission> = {
	checked_in_at: "attendance.correct_entry",
	checked_out_at: "attendance.correct_exit",
};

const conflict = (message: string) => new AppError(409, "CONFLICT", message);

const adjustmentKey = (correctionId: number) =>
	`attendance_correction:${correctionId}`;

/** The change in the overtime amount if the booking's check-out moved to `value`. */
async function financialDelta(tx: Transaction, bookingId: string, value: Date) {
	const [session] = await tx
		.select()
		.from(overtimeSessions)
		.where(eq(overtimeSessions.bookingId, bookingId));
	if (!session || session.status === "running") {
		return { delta: 0, session: null };
	}
	const corrected =
		value <= session.scheduledEndAt
			? 0
			: computeOvertime(
					session.terms,
					session.scheduledEndAt,
					session.billingStartsAt,
					value
				).estimatedAmountDirham;
	// The cap limits automatic billing only; an approved correction uses the actual time.
	const amount = corrected;
	// Earlier corrections of this booking already moved the amount (applied or pending).
	const [prior] = await tx
		.select({
			total: sql<number>`coalesce(sum(${attendanceCorrections.financialDeltaDirham}), 0)::int`,
		})
		.from(attendanceCorrections)
		.where(eq(attendanceCorrections.bookingId, bookingId));
	const current = (session.amountDirham ?? 0) + (prior?.total ?? 0);
	return { delta: amount - current, session };
}

async function applyFinancial(
	tx: Transaction,
	correctionId: number,
	sessionId: string,
	delta: number,
	actorId: string
) {
	const [charge] = await tx
		.select({ id: charges.id })
		.from(charges)
		.where(eq(charges.overtimeSessionId, sessionId));
	if (!charge) {
		throw notFound("Overtime charge");
	}
	await tx.insert(chargeAdjustments).values({
		actorId,
		chargeId: charge.id,
		deltaDirham: delta,
		idempotencyKey: adjustmentKey(correctionId),
		kind: "correction",
		reason: `attendance correction #${correctionId}`,
	});
}

async function lockTarget(tx: Transaction, input: CorrectionInput) {
	if (input.target === "visit") {
		const [found] = await tx
			.select({ guestId: visits.guestId, userId: visits.userId })
			.from(visits)
			.where(eq(visits.id, input.targetId));
		if (!found) {
			throw notFound("Visit");
		}
		const owner: Owner = {
			guestId: found.guestId ?? undefined,
			userId: found.userId ?? undefined,
		};
		// Lock order everywhere: person, then visit.
		await lockOwner(tx, owner);
		const [row] = await tx
			.select()
			.from(visits)
			.where(eq(visits.id, input.targetId))
			.for("update");
		if (!row) {
			throw notFound("Visit");
		}
		return {
			checkedInAt: row.checkedInAt,
			checkedOutAt: row.checkedOutAt,
			kind: "visit" as const,
			owner,
		};
	}
	const [row] = await tx
		.select()
		.from(bookings)
		.where(eq(bookings.id, input.targetId))
		.for("update");
	if (!row) {
		throw notFound("Booking");
	}
	if (input.field === "checked_out_at" && row.status !== "completed") {
		throw conflict("Only a completed booking's check-out can be corrected");
	}
	return {
		checkedInAt: row.checkedInAt,
		checkedOutAt: row.checkedOutAt,
		kind: "booking" as const,
		owner: null,
	};
}

type Presence = Awaited<ReturnType<typeof lockTarget>>;

/** Validates the corrected time against the other presence time; returns the old value. */
function checkedCorrection(current: Presence, input: CorrectionInput) {
	const entry = input.field === "checked_in_at";
	const oldValue = entry ? current.checkedInAt : current.checkedOutAt;
	// An open visit (e.g. flagged at closing time) gets its approved departure time here.
	const stillOpen = current.kind === "visit" && !current.checkedOutAt;
	if (!(entry || oldValue || stillOpen)) {
		throw conflict("There is no check-out to correct; record an exit instead");
	}
	const other = entry ? current.checkedOutAt : current.checkedInAt;
	if (other && (entry ? input.value > other : input.value < other)) {
		throw new AppError(
			400,
			"VALIDATION",
			"Check-out cannot be before check-in"
		);
	}
	return oldValue;
}

async function writeCorrectedTime(
	tx: Transaction,
	kind: Presence["kind"],
	input: CorrectionInput
) {
	const values =
		input.field === "checked_in_at"
			? { checkedInAt: input.value }
			: { checkedOutAt: input.value };
	if (kind === "visit") {
		await tx.update(visits).set(values).where(eq(visits.id, input.targetId));
	} else {
		await tx
			.update(bookings)
			.set(values)
			.where(eq(bookings.id, input.targetId));
	}
}

/**
 * Corrects one presence time. A booking check-out that changes the overtime amount is
 * applied financially (compensating charge adjustment) only with `charge.adjust`;
 * otherwise the time is corrected and the amount waits for a financial reviewer.
 */
export async function correctAttendance(
	{ db }: AppDeps,
	input: CorrectionInput,
	actor: StaffActor
) {
	if (!actor.permissions.has(FIELD_PERMISSION[input.field])) {
		throw financialForbidden();
	}
	if (input.value > new Date()) {
		throw new AppError(
			400,
			"VALIDATION",
			"A corrected time cannot be in the future"
		);
	}
	return await withTransaction(db, async (tx) => {
		const current = await lockTarget(tx, input);
		const oldValue = checkedCorrection(current, input);
		const { delta, session } =
			current.kind === "booking" && input.field === "checked_out_at"
				? await financialDelta(tx, input.targetId, input.value)
				: { delta: 0, session: null };
		const [correction] = await tx
			.insert(attendanceCorrections)
			.values({
				actorId: actor.id,
				bookingId: current.kind === "booking" ? input.targetId : null,
				field: input.field,
				financialDeltaDirham: delta === 0 ? null : delta,
				newValue: input.value,
				oldValue,
				reason: input.reason,
				visitId: current.kind === "visit" ? input.targetId : null,
			})
			.returning();
		if (!correction) {
			throw new Error("Correction insert returned no row");
		}
		if (
			current.owner &&
			!current.checkedOutAt &&
			input.field === "checked_out_at"
		) {
			// Approved departure of a still-open visit: a real exit at that time (spaces left,
			// running overtime closed at it); the correction row records who, why and when.
			await exit(tx, current.owner, {
				actorId: actor.id,
				at: input.value,
				deviceId: null,
				method: "manual",
				pointId: await defaultReceptionPoint(tx),
			});
		} else {
			await writeCorrectedTime(tx, current.kind, input);
		}
		const financialApplied =
			delta !== 0 && session !== null && actor.permissions.has("charge.adjust");
		if (financialApplied && session) {
			await applyFinancial(tx, correction.id, session.id, delta, actor.id);
		}
		await writeAudit(tx, {
			action: "attendance.correct",
			actorId: actor.id,
			data: {
				correctionId: correction.id,
				field: input.field,
				financialApplied,
				financialDeltaDirham: delta,
				newValue: input.value,
				oldValue,
				reason: input.reason,
			},
			entityId: input.targetId,
			entityType: current.kind,
			ipAddress: actor.ipAddress,
		});
		return {
			correction,
			financialPending: delta !== 0 && !financialApplied,
		};
	});
}

/** Corrections whose financial effect still awaits someone holding `charge.adjust`. */
export async function pendingFinancialCorrections(executor: Executor) {
	return await executor
		.select()
		.from(attendanceCorrections)
		.where(
			and(
				sql`${attendanceCorrections.financialDeltaDirham} is not null`,
				sql`not exists (select 1 from charge_adjustments a where a.idempotency_key = 'attendance_correction:' || ${attendanceCorrections.id})`
			)
		)
		.orderBy(asc(attendanceCorrections.createdAt));
}

export async function listCorrections(
	executor: Executor,
	filter: { bookingId?: string; visitId?: string }
) {
	return await executor
		.select()
		.from(attendanceCorrections)
		.where(
			and(
				filter.bookingId
					? eq(attendanceCorrections.bookingId, filter.bookingId)
					: undefined,
				filter.visitId
					? eq(attendanceCorrections.visitId, filter.visitId)
					: undefined
			)
		)
		.orderBy(desc(attendanceCorrections.createdAt))
		.limit(200);
}

/** Applies a pending financial correction once (idempotent by correction id). */
export async function applyFinancialCorrection(
	{ db }: AppDeps,
	correctionId: number,
	actor: StaffActor
) {
	if (!actor.permissions.has("charge.adjust")) {
		throw financialForbidden();
	}
	return await withTransaction(db, async (tx) => {
		const [correction] = await tx
			.select()
			.from(attendanceCorrections)
			.where(eq(attendanceCorrections.id, correctionId));
		if (!(correction?.bookingId && correction.financialDeltaDirham)) {
			throw notFound("Financial correction");
		}
		const [session] = await tx
			.select({ id: overtimeSessions.id })
			.from(overtimeSessions)
			.where(eq(overtimeSessions.bookingId, correction.bookingId));
		if (!session) {
			throw notFound("Overtime session");
		}
		await applyFinancial(
			tx,
			correctionId,
			session.id,
			correction.financialDeltaDirham,
			actor.id
		);
		await writeAudit(tx, {
			action: "attendance.correction_financial",
			actorId: actor.id,
			data: { deltaDirham: correction.financialDeltaDirham },
			entityId: String(correctionId),
			entityType: "attendance_correction",
			ipAddress: actor.ipAddress,
		});
		return { applied: true, correctionId };
	});
}

export interface OfflineOperationInput {
	guestId?: string;
	id: string;
	kind: "entry" | "exit";
	occurredAt: Date;
	userId?: string;
}

interface OfflineContext {
	deviceId: string;
	pointId: string | null;
	staffId: string;
}

type OfflineRow = typeof offlineOperations.$inferSelect;

/** Why an operation cannot be applied automatically, or null. */
async function offlineConflict(
	tx: Transaction,
	op: OfflineOperationInput,
	owner: Owner,
	receivedAt: Date
) {
	const skew = await setting<number>(tx, "offline.maxClockSkewMinutes", 5);
	const maxAge = await setting<number>(tx, "offline.maxAgeHours", 48);
	if (op.occurredAt.getTime() > receivedAt.getTime() + skew * 60_000) {
		return "occurred_in_future";
	}
	if (op.occurredAt.getTime() < receivedAt.getTime() - maxAge * 3_600_000) {
		return "too_old";
	}
	const open = await openVisit(tx, owner);
	if (op.kind === "exit") {
		if (!open) {
			return "no_open_visit";
		}
		return op.occurredAt < open.checkedInAt ? "exit_before_entry" : null;
	}
	if (open) {
		return "already_inside";
	}
	const ownerColumn = owner.userId
		? eq(visits.userId, owner.userId)
		: eq(visits.guestId, owner.guestId ?? "");
	const [overlap] = await tx
		.select({ id: visits.id })
		.from(visits)
		.where(
			and(
				ownerColumn,
				lte(visits.checkedInAt, op.occurredAt),
				or(isNull(visits.checkedOutAt), gt(visits.checkedOutAt, op.occurredAt))
			)
		)
		.limit(1);
	const [later] = await tx
		.select({ id: visits.id })
		.from(visits)
		.where(and(ownerColumn, gt(visits.checkedInAt, op.occurredAt)))
		.limit(1);
	return overlap || later ? "conflicts_with_recorded_visit" : null;
}

async function applyOffline(
	tx: Transaction,
	op: Pick<OfflineOperationInput, "kind" | "occurredAt">,
	owner: Owner,
	context: OfflineContext & { actorId: string; skipRules: boolean }
) {
	const access = {
		actorId: context.actorId,
		at: op.occurredAt,
		deviceId: context.deviceId,
		method: "manual" as const,
		pointId: context.pointId ?? (await defaultReceptionPoint(tx)),
		skipRules: context.skipRules,
	};
	return op.kind === "entry"
		? await enter(tx, owner, access)
		: await exit(tx, owner, access);
}

/**
 * One offline operation, idempotent by its client id. Clean operations are applied at
 * their real time (an exit stops overtime at `occurredAt`); anything doubtful goes to
 * review. A re-sent operation returns its first outcome.
 */
export async function syncOfflineOperation(
	{ db }: AppDeps,
	op: OfflineOperationInput,
	context: OfflineContext
): Promise<OfflineRow & { duplicate: boolean }> {
	return await withTransaction(db, async (tx) => {
		const owner: Owner = { guestId: op.guestId, userId: op.userId };
		await lockOwner(tx, owner);
		const [existing] = await tx
			.select()
			.from(offlineOperations)
			.where(eq(offlineOperations.id, op.id));
		if (existing) {
			const sameOperation =
				existing.kind === op.kind &&
				existing.userId === (op.userId ?? null) &&
				existing.guestId === (op.guestId ?? null) &&
				existing.occurredAt.getTime() === op.occurredAt.getTime();
			if (!sameOperation) {
				throw conflict(
					"This operation id was already used for another operation"
				);
			}
			return { ...existing, duplicate: true };
		}
		const receivedAt = new Date();
		let reviewReason = await offlineConflict(tx, op, owner, receivedAt);
		let visitId: string | undefined;
		if (!reviewReason) {
			const decision = await applyOffline(tx, op, owner, {
				...context,
				actorId: context.staffId,
				skipRules: false,
			});
			({ visitId } = decision);
			if (decision.result === "denied") {
				reviewReason = `denied:${decision.reason}`;
			}
		}
		const [row] = await tx
			.insert(offlineOperations)
			.values({
				deviceId: context.deviceId,
				guestId: op.guestId,
				id: op.id,
				kind: op.kind,
				occurredAt: op.occurredAt,
				receivedAt,
				reviewReason,
				staffId: context.staffId,
				status: reviewReason ? "review" : "applied",
				userId: op.userId,
				visitId,
			})
			.returning();
		if (!row) {
			throw new Error("Offline operation insert returned no row");
		}
		return { ...row, duplicate: false };
	});
}

export async function listOfflineOperations(
	executor: Executor,
	status?: OfflineRow["status"]
) {
	return await executor
		.select()
		.from(offlineOperations)
		.where(status ? eq(offlineOperations.status, status) : undefined)
		.orderBy(desc(offlineOperations.receivedAt))
		.limit(200);
}

/**
 * A reviewer (`attendance.review`) applies the operation at its recorded time (entry
 * without re-running membership rules: it already happened) or rejects it. Once only.
 */
export async function resolveOfflineOperation(
	{ db }: AppDeps,
	id: string,
	decision: { action: "apply" | "reject"; resolution: string },
	actor: StaffActor
) {
	if (!actor.permissions.has("attendance.review")) {
		throw financialForbidden();
	}
	return await withTransaction(db, async (tx) => {
		const [op] = await tx
			.select()
			.from(offlineOperations)
			.where(eq(offlineOperations.id, id))
			.for("update");
		if (!op) {
			throw notFound("Offline operation");
		}
		if (op.status !== "review") {
			throw conflict(`This operation is already ${op.status}`);
		}
		let { visitId } = op;
		if (decision.action === "apply") {
			const owner: Owner = {
				guestId: op.guestId ?? undefined,
				userId: op.userId ?? undefined,
			};
			const result = await applyOffline(tx, op, owner, {
				actorId: actor.id,
				deviceId: op.deviceId,
				pointId: null,
				skipRules: true,
				staffId: op.staffId,
			});
			if (result.result === "denied") {
				throw conflict(`Cannot apply: ${result.reason}`);
			}
			visitId = result.visitId ?? visitId;
		}
		const [row] = await tx
			.update(offlineOperations)
			.set({
				resolution: decision.resolution,
				resolvedAt: new Date(),
				resolvedBy: actor.id,
				status: decision.action === "apply" ? "applied" : "rejected",
				visitId,
			})
			.where(eq(offlineOperations.id, id))
			.returning();
		await writeAudit(tx, {
			action: `offline_operation.${decision.action}`,
			actorId: actor.id,
			data: { reason: op.reviewReason, resolution: decision.resolution },
			entityId: id,
			entityType: "offline_operation",
			ipAddress: actor.ipAddress,
		});
		return row;
	});
}
