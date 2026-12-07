import { planCredits, plans } from "@360workspacenadine/db/schema/catalog";
import { and, asc, eq, inArray } from "drizzle-orm";

import type { AppDeps } from "../../context";
import { type Executor, withTransaction, writeAudit } from "../../lib/db";
import { notFound } from "../../lib/errors";

export type CreditType = "meeting_minutes" | "printing_pages";

export interface PlanCreditInput {
	amount: number;
	creditType: CreditType;
	renewal: "once" | "monthly";
	rollover: "none" | "limited" | "full";
	rolloverMax: number | null;
	rolloverValidDays: number | null;
}

export interface PlanInput {
	billingUnit: "day" | "month";
	code: string;
	credits: PlanCreditInput[];
	descriptionAr: string | null;
	descriptionEn: string | null;
	durationDays: number;
	internetMbps: number | null;
	isActive: boolean;
	maxActiveBookings: number | null;
	maxAdvanceDays: number | null;
	nameAr: string;
	nameEn: string;
	priceDirham: number;
	sortOrder: number;
}

const creditColumns = {
	amount: planCredits.amount,
	creditType: planCredits.creditType,
	planId: planCredits.planId,
	renewal: planCredits.renewal,
	rollover: planCredits.rollover,
	rolloverMax: planCredits.rolloverMax,
	rolloverValidDays: planCredits.rolloverValidDays,
};

/** Plans with their credits, ordered for display. */
export async function loadPlans(
	executor: Executor,
	filter: { ids?: string[]; includeInactive: boolean }
) {
	const rows = await executor
		.select()
		.from(plans)
		.where(
			and(
				filter.ids ? inArray(plans.id, filter.ids) : undefined,
				filter.includeInactive ? undefined : eq(plans.isActive, true)
			)
		)
		.orderBy(asc(plans.sortOrder), asc(plans.code));
	if (rows.length === 0) {
		return [];
	}
	const credits = await executor
		.select(creditColumns)
		.from(planCredits)
		.where(
			inArray(
				planCredits.planId,
				rows.map((row) => row.id)
			)
		)
		.orderBy(asc(planCredits.creditType));
	return rows.map((plan) => ({
		...plan,
		credits: credits
			.filter((credit) => credit.planId === plan.id)
			.map(({ planId: _planId, ...credit }) => credit),
	}));
}

export async function getPlan(executor: Executor, id: string) {
	const [plan] = await loadPlans(executor, {
		ids: [id],
		includeInactive: true,
	});
	if (!plan) {
		throw notFound("Plan");
	}
	return plan;
}

export const listPlans = ({ db }: AppDeps, includeInactive: boolean) =>
	loadPlans(db, { includeInactive });

export async function createPlan(
	{ db }: AppDeps,
	input: PlanInput,
	actor: { id: string; ipAddress: string | null }
) {
	return await withTransaction(db, async (tx) => {
		const { credits, ...values } = input;
		const [created] = await tx
			.insert(plans)
			.values(values)
			.returning({ id: plans.id });
		if (!created) {
			throw new Error("Plan insert returned no row");
		}
		if (credits.length > 0) {
			await tx
				.insert(planCredits)
				.values(credits.map((credit) => ({ ...credit, planId: created.id })));
		}
		await writeAudit(tx, {
			action: "plan.create",
			actorId: actor.id,
			data: { code: input.code, priceDirham: input.priceDirham },
			entityId: created.id,
			entityType: "plan",
			ipAddress: actor.ipAddress,
		});
		return await getPlan(tx, created.id);
	});
}

/**
 * Changes a plan for future sales only: existing subscriptions keep the snapshot
 * taken when they were created. `credits`, when given, replaces the whole set.
 */
export async function updatePlan(
	{ db }: AppDeps,
	id: string,
	changes: Partial<PlanInput>,
	actor: { id: string; ipAddress: string | null }
) {
	return await withTransaction(db, async (tx) => {
		const before = await getPlan(tx, id);
		const { credits, ...values } = changes;
		if (Object.keys(values).length > 0) {
			await tx.update(plans).set(values).where(eq(plans.id, id));
		}
		if (credits) {
			await tx.delete(planCredits).where(eq(planCredits.planId, id));
			if (credits.length > 0) {
				await tx
					.insert(planCredits)
					.values(credits.map((credit) => ({ ...credit, planId: id })));
			}
		}
		const after = await getPlan(tx, id);
		await writeAudit(tx, {
			action: "plan.update",
			actorId: actor.id,
			data: {
				after: { ...changes },
				before: Object.fromEntries(
					Object.keys(changes).map((key) => [
						key,
						before[key as keyof typeof before],
					])
				),
			},
			entityId: id,
			entityType: "plan",
			ipAddress: actor.ipAddress,
		});
		return after;
	});
}
