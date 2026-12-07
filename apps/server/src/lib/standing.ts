/**
 * Unpaid-charges policy (setting `charges.unpaidPolicy`, admin-defined): a grace period,
 * an amount threshold and what an overdue balance restricts. Exit is never restricted.
 */
import { debtExemptions } from "@360workspacenadine/db/schema/billing";
import { and, eq, gt, isNull, or, sql } from "drizzle-orm";

import type { Executor } from "./db";
import { AppError } from "./errors";
import { setting } from "./settings";

export type UnpaidMode =
	| "allow"
	| "warn"
	| "block_bookings"
	| "block_entry"
	| "block_both";

export interface UnpaidPolicy {
	graceDays: number;
	mode: UnpaidMode;
	/** Restrictions apply when the overdue amount is above this (0 = any overdue amount). */
	thresholdDirham: number;
}

export const DEFAULT_UNPAID_POLICY: UnpaidPolicy = {
	graceDays: 7,
	mode: "warn",
	thresholdDirham: 0,
};

const DAY_MS = 86_400_000;

export async function unpaidPolicy(executor: Executor): Promise<UnpaidPolicy> {
	return {
		...DEFAULT_UNPAID_POLICY,
		...(await setting<Partial<UnpaidPolicy>>(
			executor,
			"charges.unpaidPolicy",
			{}
		)),
	};
}

/** What the person owes, what is overdue, and what that restricts now (with the reason). */
export async function accountStanding(executor: Executor, userId: string) {
	const policy = await unpaidPolicy(executor);
	const overdueBefore = new Date(Date.now() - policy.graceDays * DAY_MS);
	const result = await executor.execute<{
		outstanding: number;
		overdue: number;
	}>(sql`
		select coalesce(sum(b.due - b.paid), 0)::int as outstanding,
		       coalesce(sum(b.due - b.paid) filter (where c.created_at <= ${overdueBefore.toISOString()}::timestamptz), 0)::int as overdue
		from charges c cross join lateral charge_balance(c.id) b
		where c.user_id = ${userId}`);
	const [row] = result.rows;
	const [exemption] = await executor
		.select({
			expiresAt: debtExemptions.expiresAt,
			reason: debtExemptions.reason,
		})
		.from(debtExemptions)
		.where(
			and(
				eq(debtExemptions.userId, userId),
				or(
					isNull(debtExemptions.expiresAt),
					gt(debtExemptions.expiresAt, new Date())
				)
			)
		);
	const overdueDirham = Number(row?.overdue ?? 0);
	const over = overdueDirham > policy.thresholdDirham;
	const restricted = over && !exemption;
	return {
		exempt: Boolean(exemption),
		exemptUntil: exemption?.expiresAt ?? null,
		outstandingDirham: Number(row?.outstanding ?? 0),
		overdueDirham,
		policy,
		restrictions: {
			bookings:
				restricted &&
				(policy.mode === "block_bookings" || policy.mode === "block_both"),
			entry:
				restricted &&
				(policy.mode === "block_entry" || policy.mode === "block_both"),
			exit: false,
		},
		warning: over && policy.mode !== "allow",
	};
}

/** Throws the explained refusal when the policy blocks new bookings for this person. */
export async function assertMayBook(executor: Executor, userId: string) {
	const standing = await accountStanding(executor, userId);
	if (standing.restrictions.bookings) {
		throw new AppError(
			409,
			"UNPAID_CHARGES",
			`New bookings are paused until overdue charges (${standing.overdueDirham} dirhams) are paid`,
			{
				outstandingDirham: standing.outstandingDirham,
				overdueDirham: standing.overdueDirham,
			}
		);
	}
}
