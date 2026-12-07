import { user } from "@360workspacenadine/db/schema/auth";
import {
	creditLedger,
	type PlanSnapshot,
	payments,
	subscriptions,
} from "@360workspacenadine/db/schema/billing";
import { bookings } from "@360workspacenadine/db/schema/bookings";
import {
	and,
	desc,
	eq,
	gte,
	inArray,
	lt,
	lte,
	or,
	type SQL,
	sql,
} from "drizzle-orm";

import type { AppDeps } from "../../context";
import {
	type Executor,
	notify,
	type Transaction,
	withTransaction,
	writeAudit,
} from "../../lib/db";
import { AppError, notFound } from "../../lib/errors";
import {
	type FinancialPermission,
	financialForbidden,
} from "../../lib/financial";
import { type Cursor, toPage } from "../../lib/pagination";
import { type CreditType, getPlan } from "../plans/service";

const DAY_MS = 86_400_000;

export interface Actor {
	id: string;
	ipAddress: string | null;
}

type SubscriptionRow = typeof subscriptions.$inferSelect;
type SubscriptionStatus = SubscriptionRow["status"];

const conflict = (message: string) => new AppError(409, "CONFLICT", message);

async function lockSubscription(
	tx: Transaction,
	id: string
): Promise<SubscriptionRow> {
	const [row] = await tx
		.select()
		.from(subscriptions)
		.where(eq(subscriptions.id, id))
		.for("update");
	if (!row) {
		throw notFound("Subscription");
	}
	return row;
}

function requireStatus(
	row: SubscriptionRow,
	allowed: SubscriptionStatus[],
	action: string
) {
	if (!allowed.includes(row.status)) {
		throw conflict(`Cannot ${action} a ${row.status} subscription`);
	}
}

/** Only approved, non-suspended subscriber accounts can hold a subscription. */
async function requireEligibleSubscriber(executor: Executor, userId: string) {
	const [row] = await executor
		.select({
			approvalStatus: user.approvalStatus,
			banned: user.banned,
			role: user.role,
		})
		.from(user)
		.where(eq(user.id, userId));
	if (!row) {
		throw notFound("User");
	}
	if (
		row.role !== "subscriber" ||
		row.approvalStatus !== "approved" ||
		row.banned
	) {
		throw conflict("Only approved, active subscriber accounts can subscribe");
	}
}

/** Freezes the plan's current terms; later plan edits never change this subscription. */
async function snapshotPlan(executor: Executor, planId: string) {
	const plan = await getPlan(executor, planId);
	if (!plan.isActive) {
		throw conflict("This plan is not on sale");
	}
	const snapshot: PlanSnapshot = {
		billingUnit: plan.billingUnit,
		code: plan.code,
		credits: plan.credits.map((credit) => ({
			amount: credit.amount,
			creditType: credit.creditType,
			renewal: credit.renewal,
			rollover: credit.rollover,
			rolloverMax: credit.rolloverMax,
			rolloverValidDays: credit.rolloverValidDays,
		})),
		durationDays: plan.durationDays,
		internetMbps: plan.internetMbps,
		maxActiveBookings: plan.maxActiveBookings,
		maxAdvanceDays: plan.maxAdvanceDays,
		nameAr: plan.nameAr,
		nameEn: plan.nameEn,
		priceDirham: plan.priceDirham,
	};
	return { plan, snapshot };
}

/** Net amount received: payments minus refunds. */
async function netPaid(executor: Executor, subscriptionId: string) {
	const [row] = await executor
		.select({
			net: sql<number>`coalesce(sum(case when ${payments.kind} = 'payment' then ${payments.amountDirham} else -${payments.amountDirham} end), 0)::int`,
		})
		.from(payments)
		.where(eq(payments.subscriptionId, subscriptionId));
	return row?.net ?? 0;
}

export async function balancesOf(
	executor: Executor,
	subscriptionIds: string[]
) {
	const result = new Map<string, Record<CreditType, number>>();
	for (const id of subscriptionIds) {
		result.set(id, { meeting_minutes: 0, printing_pages: 0 });
	}
	if (subscriptionIds.length === 0) {
		return result;
	}
	const rows = await executor
		.select({
			balance: sql<number>`sum(${creditLedger.delta})::int`,
			creditType: creditLedger.creditType,
			subscriptionId: creditLedger.subscriptionId,
		})
		.from(creditLedger)
		.where(inArray(creditLedger.subscriptionId, subscriptionIds))
		.groupBy(creditLedger.subscriptionId, creditLedger.creditType);
	for (const row of rows) {
		const balances = result.get(row.subscriptionId);
		if (balances) {
			balances[row.creditType] = row.balance;
		}
	}
	return result;
}

/** Activates a fully paid pending subscription and grants its first credits, exactly once. */
async function activateIfPaid(
	tx: Transaction,
	row: SubscriptionRow,
	actor: Actor
) {
	if (row.status !== "pending_payment") {
		return;
	}
	if ((await netPaid(tx, row.id)) < row.priceDirham) {
		return;
	}
	await tx
		.update(subscriptions)
		.set({ status: "active" })
		.where(
			and(
				eq(subscriptions.id, row.id),
				eq(subscriptions.status, "pending_payment")
			)
		);
	const credits = row.planSnapshot.credits ?? [];
	if (credits.length > 0) {
		await tx
			.insert(creditLedger)
			.values(
				credits.map((credit) => ({
					actorId: actor.id,
					creditType: credit.creditType,
					delta: credit.amount,
					idempotencyKey: `grant:${row.id}:${credit.creditType}`,
					note: "plan credits",
					reason: "grant" as const,
					subscriptionId: row.id,
				}))
			)
			.onConflictDoNothing();
	}
	await writeAudit(tx, {
		action: "subscription.activate",
		actorId: actor.id,
		entityId: row.id,
		entityType: "subscription",
		ipAddress: actor.ipAddress,
	});
}

/** Hides money (payments, amount paid) from staff without `payment.read`. */
export function forViewer<
	T extends { paidDirham: number; payments: unknown[] },
>(
	detail: T,
	allowed: ReadonlySet<FinancialPermission>
): T | Omit<T, "paidDirham" | "payments"> {
	if (allowed.has("payment.read")) {
		return detail;
	}
	const { paidDirham: _paid, payments: _payments, ...rest } = detail;
	return rest;
}

export async function getSubscriptionDetail(executor: Executor, id: string) {
	const [row] = await executor
		.select()
		.from(subscriptions)
		.where(eq(subscriptions.id, id));
	if (!row) {
		throw notFound("Subscription");
	}
	// Sequential: the executor may be a transaction, which runs one query at a time.
	const balances = await balancesOf(executor, [id]);
	const paid = await netPaid(executor, id);
	const paymentRows = await executor
		.select()
		.from(payments)
		.where(eq(payments.subscriptionId, id))
		.orderBy(desc(payments.receivedAt));
	return {
		...row,
		balances: balances.get(id),
		paidDirham: paid,
		payments: paymentRows,
	};
}

export async function createSubscription(
	{ db }: AppDeps,
	input: { planId: string; startsAt?: Date; userId: string },
	actor: Actor
) {
	return await withTransaction(db, async (tx) => {
		await requireEligibleSubscriber(tx, input.userId);
		const { plan, snapshot } = await snapshotPlan(tx, input.planId);
		const startsAt = input.startsAt ?? new Date();
		const [row] = await tx
			.insert(subscriptions)
			.values({
				createdBy: actor.id,
				endsAt: new Date(startsAt.getTime() + plan.durationDays * DAY_MS),
				planId: plan.id,
				planSnapshot: snapshot,
				priceDirham: plan.priceDirham,
				startsAt,
				userId: input.userId,
			})
			.returning();
		if (!row) {
			throw new Error("Subscription insert returned no row");
		}
		await writeAudit(tx, {
			action: "subscription.create",
			actorId: actor.id,
			data: { planCode: plan.code, priceDirham: plan.priceDirham },
			entityId: row.id,
			entityType: "subscription",
			ipAddress: actor.ipAddress,
		});
		await activateIfPaid(tx, row, actor);
		return await getSubscriptionDetail(tx, row.id);
	});
}

/** Creates the next period, starting when the current one ends (at most one successor). */
export async function renewSubscription(
	{ db }: AppDeps,
	id: string,
	input: { planId?: string },
	actor: Actor
) {
	return await withTransaction(db, async (tx) => {
		const current = await lockSubscription(tx, id);
		requireStatus(current, ["active", "suspended"], "renew");
		await requireEligibleSubscriber(tx, current.userId);
		const { plan, snapshot } = await snapshotPlan(
			tx,
			input.planId ?? current.planId
		);
		const startsAt = current.endsAt;
		const [row] = await tx
			.insert(subscriptions)
			.values({
				createdBy: actor.id,
				endsAt: new Date(startsAt.getTime() + plan.durationDays * DAY_MS),
				planId: plan.id,
				planSnapshot: snapshot,
				priceDirham: plan.priceDirham,
				renewedFromId: current.id,
				startsAt,
				userId: current.userId,
			})
			.returning();
		if (!row) {
			throw new Error("Subscription insert returned no row");
		}
		await writeAudit(tx, {
			action: "subscription.renew",
			actorId: actor.id,
			data: { planCode: plan.code, renewedFromId: current.id },
			entityId: row.id,
			entityType: "subscription",
			ipAddress: actor.ipAddress,
		});
		await activateIfPaid(tx, row, actor);
		return await getSubscriptionDetail(tx, row.id);
	});
}

export interface PaymentInput {
	amountDirham: number;
	kind: "payment" | "refund";
	method: "cash" | "bank_transfer" | "card_terminal";
	note?: string;
	reference?: string;
}

/**
 * Records money received or refunded. Payments may be partial but never exceed the
 * price; refunds never exceed what was received. Full payment activates the subscription.
 */
export async function recordPayment(
	{ db }: AppDeps,
	id: string,
	input: PaymentInput,
	actor: Actor,
	allowed: ReadonlySet<FinancialPermission>
) {
	return await withTransaction(db, async (tx) => {
		const row = await lockSubscription(tx, id);
		const paid = await netPaid(tx, id);
		if (input.kind === "payment") {
			requireStatus(row, ["pending_payment"], "take a payment for");
			if (row.endsAt <= new Date()) {
				throw conflict("This subscription period has already ended");
			}
			if (paid + input.amountDirham > row.priceDirham) {
				throw conflict(
					`Payment exceeds the amount due (${row.priceDirham - paid} dirhams)`
				);
			}
			// Settling the balance is a payment; anything less is an installment.
			const settles = paid + input.amountDirham === row.priceDirham;
			if (!allowed.has(settles ? "payment.record" : "payment.installment")) {
				throw financialForbidden();
			}
		} else if (!allowed.has("payment.refund")) {
			throw financialForbidden();
		} else if (input.amountDirham > paid) {
			throw conflict(`Refund exceeds the amount received (${paid} dirhams)`);
		}
		const [payment] = await tx
			.insert(payments)
			.values({
				amountDirham: input.amountDirham,
				kind: input.kind,
				method: input.method,
				note: input.note,
				receivedBy: actor.id,
				reference: input.reference,
				subscriptionId: id,
			})
			.returning({ id: payments.id });
		await writeAudit(tx, {
			action: `payment.${input.kind}`,
			actorId: actor.id,
			data: {
				amountDirham: input.amountDirham,
				method: input.method,
				paymentId: payment?.id,
			},
			entityId: id,
			entityType: "subscription",
			ipAddress: actor.ipAddress,
		});
		await activateIfPaid(tx, row, actor);
		return await getSubscriptionDetail(tx, id);
	});
}

/** Writes an expiration entry for every positive balance (credits are forfeited). */
async function forfeitCredits(tx: Transaction, row: SubscriptionRow) {
	const balances = (await balancesOf(tx, [row.id])).get(row.id);
	for (const [creditType, balance] of Object.entries(balances ?? {})) {
		if (balance > 0) {
			// biome-ignore lint/performance/noAwaitInLoops: at most two credit types, same transaction.
			await tx
				.insert(creditLedger)
				.values({
					creditType: creditType as CreditType,
					delta: -balance,
					idempotencyKey: `expire:${row.id}:${creditType}`,
					note: "subscription cancelled",
					reason: "expiration",
					subscriptionId: row.id,
				})
				.onConflictDoNothing();
		}
	}
}

export async function changeStatus(
	{ db }: AppDeps,
	id: string,
	action: "suspend" | "resume" | "cancel",
	reason: string | undefined,
	actor: Actor
) {
	return await withTransaction(db, async (tx) => {
		const row = await lockSubscription(tx, id);
		const now = new Date();
		if (action === "suspend") {
			requireStatus(row, ["active"], "suspend");
			await tx
				.update(subscriptions)
				.set({ status: "suspended", suspendedAt: now })
				.where(eq(subscriptions.id, id));
		} else if (action === "resume") {
			requireStatus(row, ["suspended"], "resume");
			if (row.endsAt <= now) {
				throw conflict("This subscription period has already ended");
			}
			await tx
				.update(subscriptions)
				.set({ status: "active", suspendedAt: null })
				.where(eq(subscriptions.id, id));
		} else {
			requireStatus(row, ["pending_payment", "active", "suspended"], "cancel");
			await tx
				.update(subscriptions)
				.set({ cancelledAt: now, status: "cancelled" })
				.where(eq(subscriptions.id, id));
			const cancelled = await tx
				.update(bookings)
				.set({
					cancelledAt: now,
					cancelledBy: actor.id,
					cancelReason: "subscription cancelled",
					status: "cancelled",
				})
				.where(
					and(
						eq(bookings.subscriptionId, id),
						eq(bookings.status, "confirmed"),
						sql`${bookings.startsAt} > now()`
					)
				)
				.returning({ id: bookings.id });
			for (const booking of cancelled) {
				// biome-ignore lint/performance/noAwaitInLoops: same transaction; few future bookings.
				await notify(tx, row.userId, "booking_cancelled", {
					bookingId: booking.id,
					reason: "subscription cancelled",
				});
			}
			await forfeitCredits(tx, row);
		}
		await writeAudit(tx, {
			action: `subscription.${action}`,
			actorId: actor.id,
			data: reason ? { reason } : undefined,
			entityId: id,
			entityType: "subscription",
			ipAddress: actor.ipAddress,
		});
		return await getSubscriptionDetail(tx, id);
	});
}

/** Audited manual correction of a balance; the ledger trigger keeps it non-negative. */
export async function adjustCredits(
	{ db }: AppDeps,
	id: string,
	input: { creditType: CreditType; delta: number; note: string },
	actor: Actor
) {
	return await withTransaction(db, async (tx) => {
		const row = await lockSubscription(tx, id);
		requireStatus(row, ["active", "suspended"], "adjust credits of");
		await tx.insert(creditLedger).values({
			actorId: actor.id,
			creditType: input.creditType,
			delta: input.delta,
			note: input.note,
			reason: "adjustment",
			subscriptionId: id,
		});
		await writeAudit(tx, {
			action: "credits.adjust",
			actorId: actor.id,
			data: input,
			entityId: id,
			entityType: "subscription",
			ipAddress: actor.ipAddress,
		});
		return await getSubscriptionDetail(tx, id);
	});
}

/**
 * Records consumption at the desk (printing, meeting minutes without a booking).
 * `requestId` makes a retried submission a no-op instead of a double charge.
 */
export async function recordUsage(
	{ db }: AppDeps,
	id: string,
	input: {
		amount: number;
		creditType: CreditType;
		note?: string;
		requestId?: string;
	},
	actor: Actor
) {
	return await withTransaction(db, async (tx) => {
		const row = await lockSubscription(tx, id);
		requireStatus(row, ["active"], "record usage on");
		const now = new Date();
		if (row.startsAt > now || row.endsAt <= now) {
			throw conflict("This subscription is not in its period");
		}
		const inserted = await tx
			.insert(creditLedger)
			.values({
				actorId: actor.id,
				creditType: input.creditType,
				delta: -input.amount,
				idempotencyKey: input.requestId
					? `usage:${id}:${input.requestId}`
					: undefined,
				note: input.note,
				reason: "usage",
				subscriptionId: id,
			})
			.onConflictDoNothing()
			.returning({ id: creditLedger.id });
		const replayed = inserted.length === 0;
		if (!replayed) {
			await writeAudit(tx, {
				action: "credits.usage",
				actorId: actor.id,
				data: { amount: input.amount, creditType: input.creditType },
				entityId: id,
				entityType: "subscription",
				ipAddress: actor.ipAddress,
			});
		}
		return { ...(await getSubscriptionDetail(tx, id)), replayed };
	});
}

const createdBefore = (
	table: typeof subscriptions | typeof payments,
	cursor: Cursor | null
): SQL | undefined =>
	cursor
		? or(
				lt(table.createdAt, cursor.createdAt),
				and(eq(table.createdAt, cursor.createdAt), lt(table.id, cursor.id))
			)
		: undefined;

export async function listSubscriptions(
	{ db }: AppDeps,
	filter: {
		cursor: Cursor | null;
		limit: number;
		status?: SubscriptionStatus;
		userId?: string;
	}
) {
	const rows = await db
		.select({
			createdAt: subscriptions.createdAt,
			endsAt: subscriptions.endsAt,
			id: subscriptions.id,
			planCode: sql<string>`${subscriptions.planSnapshot} ->> 'code'`,
			priceDirham: subscriptions.priceDirham,
			renewedFromId: subscriptions.renewedFromId,
			startsAt: subscriptions.startsAt,
			status: subscriptions.status,
			userId: subscriptions.userId,
			userName: user.name,
		})
		.from(subscriptions)
		.innerJoin(user, eq(user.id, subscriptions.userId))
		.where(
			and(
				filter.userId ? eq(subscriptions.userId, filter.userId) : undefined,
				filter.status ? eq(subscriptions.status, filter.status) : undefined,
				createdBefore(subscriptions, filter.cursor)
			)
		)
		.orderBy(desc(subscriptions.createdAt), desc(subscriptions.id))
		.limit(filter.limit + 1);
	return toPage(rows, filter.limit);
}

export async function listLedger(
	executor: Executor,
	subscriptionId: string,
	page: { before?: number; limit: number }
) {
	const rows = await executor
		.select({
			bookingId: creditLedger.bookingId,
			createdAt: creditLedger.createdAt,
			creditType: creditLedger.creditType,
			delta: creditLedger.delta,
			expiresAt: creditLedger.expiresAt,
			id: creditLedger.id,
			note: creditLedger.note,
			reason: creditLedger.reason,
		})
		.from(creditLedger)
		.where(
			and(
				eq(creditLedger.subscriptionId, subscriptionId),
				page.before === undefined ? undefined : lt(creditLedger.id, page.before)
			)
		)
		.orderBy(desc(creditLedger.id))
		.limit(page.limit + 1);
	const items = rows.slice(0, page.limit);
	return {
		items,
		nextBefore: rows.length > page.limit ? (items.at(-1)?.id ?? null) : null,
	};
}

export async function listPayments(
	{ db }: AppDeps,
	filter: { cursor: Cursor | null; from?: Date; limit: number; to?: Date }
) {
	const rows = await db
		.select({
			amountDirham: payments.amountDirham,
			bookingId: payments.bookingId,
			createdAt: payments.createdAt,
			id: payments.id,
			kind: payments.kind,
			method: payments.method,
			note: payments.note,
			receivedAt: payments.receivedAt,
			receivedBy: payments.receivedBy,
			reference: payments.reference,
			subscriptionId: payments.subscriptionId,
		})
		.from(payments)
		.where(
			and(
				filter.from ? gte(payments.receivedAt, filter.from) : undefined,
				filter.to ? lte(payments.receivedAt, filter.to) : undefined,
				createdBefore(payments, filter.cursor)
			)
		)
		.orderBy(desc(payments.createdAt), desc(payments.id))
		.limit(filter.limit + 1);
	return toPage(rows, filter.limit);
}

const MY_SUBSCRIPTIONS_LIMIT = 24;

/** The signed-in subscriber's periods (newest first) with balances; no payment internals. */
export async function mySubscriptions({ db }: AppDeps, userId: string) {
	const rows = await db
		.select({
			cancelledAt: subscriptions.cancelledAt,
			endsAt: subscriptions.endsAt,
			id: subscriptions.id,
			planSnapshot: subscriptions.planSnapshot,
			priceDirham: subscriptions.priceDirham,
			renewedFromId: subscriptions.renewedFromId,
			startsAt: subscriptions.startsAt,
			status: subscriptions.status,
		})
		.from(subscriptions)
		.where(eq(subscriptions.userId, userId))
		.orderBy(desc(subscriptions.startsAt))
		.limit(MY_SUBSCRIPTIONS_LIMIT);
	const balances = await balancesOf(
		db,
		rows.map((row) => row.id)
	);
	return rows.map((row) => ({ ...row, balances: balances.get(row.id) }));
}

export async function myLedger(
	{ db }: AppDeps,
	userId: string,
	subscriptionId: string,
	page: { before?: number; limit: number }
) {
	const [owned] = await db
		.select({ id: subscriptions.id })
		.from(subscriptions)
		.where(
			and(
				eq(subscriptions.id, subscriptionId),
				eq(subscriptions.userId, userId)
			)
		);
	if (!owned) {
		throw notFound("Subscription");
	}
	return await listLedger(db, subscriptionId, page);
}
