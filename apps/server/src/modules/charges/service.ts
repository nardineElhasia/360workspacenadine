/**
 * Receivables (overtime, day passes, room fees). The amount due is the charge plus its
 * append-only adjustments; the amount paid is payments minus refunds. Both are kept apart
 * and bounded by database triggers; nothing is deleted or rewritten.
 */
import {
	chargeAdjustments,
	charges,
	payments,
	staffDiscountLimits,
} from "@360workspacenadine/db/schema/billing";
import { bookings } from "@360workspacenadine/db/schema/bookings";
import { overtimeSessions } from "@360workspacenadine/db/schema/overtime";
import { and, desc, eq, sql } from "drizzle-orm";

import type { AppDeps } from "../../context";
import {
	type Executor,
	notify,
	type Transaction,
	withTransaction,
	writeAudit,
} from "../../lib/db";
import { AppError, notFound } from "../../lib/errors";
import { financialForbidden, type StaffPermission } from "../../lib/financial";
import { computeOvertime } from "../../lib/overtime";

export interface ChargeActor {
	id: string;
	ipAddress: string | null;
	isAdmin: boolean;
	permissions: ReadonlySet<StaffPermission>;
}

// Qualified explicitly: inside the subqueries an unqualified "id" would bind to the inner table.
const due = sql<number>`("charges"."amount_dirham" + coalesce((select sum(a.delta_dirham) from charge_adjustments a where a.charge_id = "charges"."id"), 0))::int`;
const paid = sql<number>`coalesce((select sum(case when p.kind = 'payment' then p.amount_dirham else -p.amount_dirham end) from payments p where p.charge_id = "charges"."id"), 0)::int`;

const chargeColumns = {
	amountDirham: charges.amountDirham,
	approvedAt: charges.approvedAt,
	bookingId: charges.bookingId,
	createdAt: charges.createdAt,
	description: charges.description,
	dueDirham: due,
	guestId: charges.guestId,
	id: charges.id,
	kind: charges.kind,
	overtimeSessionId: charges.overtimeSessionId,
	paidDirham: paid,
	/** Member or guest the charge belongs to (for the reception and admin lists). */
	personName: sql<
		string | null
	>`coalesce((select u.name from "user" u where u.id = "charges"."user_id"), (select g.full_name from guests g where g.id = "charges"."guest_id"))`,
	requiresReview: charges.requiresReview,
	userId: charges.userId,
};

export type ChargeState = "open" | "settled" | "review";

const stateFilter = (state: ChargeState) => {
	if (state === "review") {
		return sql`${charges.requiresReview} and ${charges.approvedAt} is null`;
	}
	return state === "settled" ? sql`${paid} >= ${due}` : sql`${paid} < ${due}`;
};

const LIST_LIMIT = 200;

export async function listCharges(
	executor: Executor,
	filter: { guestId?: string; state?: ChargeState; userId?: string }
) {
	return await executor
		.select(chargeColumns)
		.from(charges)
		.where(
			and(
				filter.userId ? eq(charges.userId, filter.userId) : undefined,
				filter.guestId ? eq(charges.guestId, filter.guestId) : undefined,
				filter.state ? stateFilter(filter.state) : undefined
			)
		)
		.orderBy(desc(charges.createdAt))
		.limit(LIST_LIMIT);
}

export async function getCharge(
	executor: Executor,
	id: string,
	ownerId?: string
) {
	const [row] = await executor
		.select(chargeColumns)
		.from(charges)
		.where(
			and(eq(charges.id, id), ownerId ? eq(charges.userId, ownerId) : undefined)
		);
	if (!row) {
		throw notFound("Charge");
	}
	const [adjustments, paymentRows] = [
		await executor
			.select()
			.from(chargeAdjustments)
			.where(eq(chargeAdjustments.chargeId, id))
			.orderBy(chargeAdjustments.createdAt),
		await executor
			.select({
				amountDirham: payments.amountDirham,
				createdAt: payments.createdAt,
				id: payments.id,
				kind: payments.kind,
				method: payments.method,
				reference: payments.reference,
			})
			.from(payments)
			.where(eq(payments.chargeId, id))
			.orderBy(payments.createdAt),
	];
	const discountDirham = -adjustments
		.filter((a) => a.kind === "discount")
		.reduce((sum, a) => sum + a.deltaDirham, 0);
	return {
		...row,
		adjustments,
		discountDirham,
		overtimeReview: await overtimeReview(executor, row.overtimeSessionId),
		payments: paymentRows,
	};
}

/**
 * For an overtime charge: the actual occupancy (until check-out, or now if still inside)
 * and what it would cost without the automatic cap, so a reviewer can correct the charge.
 * Reaching the cap never waives the rest automatically.
 */
async function overtimeReview(executor: Executor, sessionId: string | null) {
	if (!sessionId) {
		return null;
	}
	const [row] = await executor
		.select({ booking: bookings, session: overtimeSessions })
		.from(overtimeSessions)
		.innerJoin(bookings, eq(bookings.id, overtimeSessions.bookingId))
		.where(eq(overtimeSessions.id, sessionId));
	if (!row) {
		return null;
	}
	const { booking, session } = row;
	const actualEnd = booking.checkedOutAt ?? new Date();
	const actual = computeOvertime(
		session.terms,
		session.scheduledEndAt,
		session.billingStartsAt,
		actualEnd
	);
	return {
		actualBillableMinutes: actual.billableMinutes,
		actualEnd,
		billedMinutes: session.billableMinutes,
		capped: session.endReason === "cap",
		stillInside: booking.checkedOutAt === null,
		uncappedAmountDirham: actual.estimatedAmountDirham,
	};
}

/** The receptionist's own discount ceiling in percent (0 when none was set). */
async function discountCeiling(executor: Executor, userId: string) {
	const [row] = await executor
		.select({ maxPercent: staffDiscountLimits.maxPercent })
		.from(staffDiscountLimits)
		.where(eq(staffDiscountLimits.userId, userId));
	return row?.maxPercent ?? 0;
}

/**
 * Applies a discount within the actor's ceiling, cumulatively per charge, under the charge
 * row lock (concurrent or repeated discounts cannot exceed it). Reason is mandatory.
 */
export async function discountCharge(
	tx: Transaction,
	charge: { amountDirham: number; discountDirham: number; id: string },
	amountDirham: number,
	reason: string,
	actor: ChargeActor
) {
	if (!actor.permissions.has("charge.discount")) {
		throw financialForbidden();
	}
	if (!actor.isAdmin) {
		const ceiling = await discountCeiling(tx, actor.id);
		const total = charge.discountDirham + amountDirham;
		if (total * 100 > charge.amountDirham * ceiling) {
			throw new AppError(
				409,
				"DISCOUNT_LIMIT",
				`Discounts are limited to ${ceiling}% of the charge`
			);
		}
	}
	await tx.insert(chargeAdjustments).values({
		actorId: actor.id,
		chargeId: charge.id,
		deltaDirham: -amountDirham,
		kind: "discount",
		reason,
	});
}

async function lockCharge(tx: Transaction, id: string) {
	const [row] = await tx
		.select({ id: charges.id })
		.from(charges)
		.where(eq(charges.id, id))
		.for("update");
	if (!row) {
		throw notFound("Charge");
	}
	return await getCharge(tx, id);
}

export interface ChargePaymentInput {
	amountDirham: number;
	kind: "payment" | "refund";
	method: "cash" | "bank_transfer" | "card_terminal";
	note?: string;
	reference?: string;
}

/** Cash, transfer or card-terminal payment (full: `payment.record`, partial: `payment.installment`) or refund. */
export async function recordChargePayment(
	{ db }: AppDeps,
	id: string,
	input: ChargePaymentInput,
	actor: ChargeActor
) {
	return await withTransaction(db, async (tx) => {
		const charge = await lockCharge(tx, id);
		const balance = charge.dueDirham - charge.paidDirham;
		let needed: StaffPermission = "payment.refund";
		if (input.kind === "payment") {
			needed =
				input.amountDirham === balance
					? "payment.record"
					: "payment.installment";
		}
		if (!actor.permissions.has(needed)) {
			throw financialForbidden();
		}
		const [payment] = await tx
			.insert(payments)
			.values({
				amountDirham: input.amountDirham,
				chargeId: id,
				kind: input.kind,
				method: input.method,
				note: input.note,
				receivedBy: actor.id,
				reference: input.reference,
			})
			.returning({ id: payments.id });
		await writeAudit(tx, {
			action: `charge.${input.kind}`,
			actorId: actor.id,
			data: {
				amountDirham: input.amountDirham,
				method: input.method,
				paymentId: payment?.id,
			},
			entityId: id,
			entityType: "charge",
			ipAddress: actor.ipAddress,
		});
		if (charge.userId && input.kind === "payment") {
			await notify(tx, charge.userId, "payment_received", {
				amountDirham: input.amountDirham,
				chargeId: id,
				paymentId: payment?.id,
			});
		}
		return await getCharge(tx, id);
	});
}

const ADJUSTMENT_PERMISSION = {
	correction: "charge.adjust",
	discount: "charge.discount",
	waiver: "charge.waive",
} as const satisfies Record<string, StaffPermission>;

export interface AdjustmentInput {
	/** Signed for corrections; a positive reduction for discounts and waivers. */
	amountDirham: number;
	idempotencyKey?: string;
	kind: keyof typeof ADJUSTMENT_PERMISSION;
	reason: string;
}

/**
 * Discount (`charge.discount`, reason and per-receptionist ceiling in `staff_discount_limits`),
 * waiver of the remaining balance or part of it (`charge.waive`), or correction up or down
 * (`charge.adjust`). Appended, never edited; the trigger keeps due ≥ paid.
 */
export async function adjustCharge(
	{ db }: AppDeps,
	id: string,
	input: AdjustmentInput,
	actor: ChargeActor
) {
	if (!actor.permissions.has(ADJUSTMENT_PERMISSION[input.kind])) {
		throw financialForbidden();
	}
	return await withTransaction(db, async (tx) => {
		const charge = await lockCharge(tx, id);
		const delta =
			input.kind === "correction" ? input.amountDirham : -input.amountDirham;
		if (input.kind === "discount") {
			await discountCharge(tx, charge, input.amountDirham, input.reason, actor);
		} else {
			await tx.insert(chargeAdjustments).values({
				actorId: actor.id,
				chargeId: id,
				deltaDirham: delta,
				idempotencyKey: input.idempotencyKey,
				kind: input.kind,
				reason: input.reason,
			});
		}
		await writeAudit(tx, {
			action: `charge.${input.kind}`,
			actorId: actor.id,
			data: { deltaDirham: delta, reason: input.reason },
			entityId: id,
			entityType: "charge",
			ipAddress: actor.ipAddress,
		});
		return await getCharge(tx, id);
	});
}

/** Approves a charge held for review (cap reached, correction): payments are then accepted. */
export async function approveCharge(
	{ db }: AppDeps,
	id: string,
	reason: string | undefined,
	actor: ChargeActor
) {
	if (!actor.permissions.has("charge.approve")) {
		throw financialForbidden();
	}
	return await withTransaction(db, async (tx) => {
		const [row] = await tx
			.update(charges)
			.set({ approvedAt: new Date(), approvedBy: actor.id })
			.where(
				and(
					eq(charges.id, id),
					eq(charges.requiresReview, true),
					sql`${charges.approvedAt} is null`
				)
			)
			.returning({ id: charges.id, userId: charges.userId });
		if (!row) {
			throw new AppError(409, "CONFLICT", "No charge awaiting review");
		}
		await writeAudit(tx, {
			action: "charge.approve",
			actorId: actor.id,
			data: { reason },
			entityId: id,
			entityType: "charge",
			ipAddress: actor.ipAddress,
		});
		return await getCharge(tx, id);
	});
}
