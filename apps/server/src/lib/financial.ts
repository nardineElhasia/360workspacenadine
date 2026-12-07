import { financialPermission } from "@360workspacenadine/db/schema/enums";
import { staffPermissions } from "@360workspacenadine/db/schema/system";
import { eq } from "drizzle-orm";
import type { Context, MiddlewareHandler } from "hono";

import type { AppEnv } from "../context";
import { approvedUser } from "../middleware/auth";
import type { Executor } from "./db";
import { AppError } from "./errors";

export type FinancialPermission =
	(typeof financialPermission.enumValues)[number];

export const FINANCIAL_PERMISSIONS = financialPermission.enumValues;

/**
 * Admins hold every financial permission; receptionists only what an admin granted
 * (read from the database on each call, so changes apply immediately); others none.
 */
export async function financialPermissionsOf(
	executor: Executor,
	user: { id: string; role: string }
): Promise<ReadonlySet<FinancialPermission>> {
	if (user.role === "admin") {
		return new Set(FINANCIAL_PERMISSIONS);
	}
	if (user.role !== "receptionist") {
		return new Set();
	}
	const rows = await executor
		.select({ permission: staffPermissions.permission })
		.from(staffPermissions)
		.where(eq(staffPermissions.userId, user.id));
	return new Set(rows.map((row) => row.permission));
}

export const currentFinancialPermissions = (c: Context<AppEnv>) =>
	financialPermissionsOf(c.var.deps.db, approvedUser(c));

export const financialForbidden = () =>
	new AppError(403, "FORBIDDEN", "Permission denied");

/** Route guard: the approved user holds at least one of the given financial permissions. */
export const requireFinancial =
	(...anyOf: FinancialPermission[]): MiddlewareHandler<AppEnv> =>
	async (c, next) => {
		const held = await currentFinancialPermissions(c);
		if (!anyOf.some((permission) => held.has(permission))) {
			throw financialForbidden();
		}
		await next();
	};
