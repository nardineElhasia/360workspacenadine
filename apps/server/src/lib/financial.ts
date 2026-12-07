import { staffPermission } from "@360workspacenadine/db/schema/enums";
import { staffPermissions } from "@360workspacenadine/db/schema/system";
import { eq } from "drizzle-orm";
import type { Context, MiddlewareHandler } from "hono";

import type { AppEnv } from "../context";
import { approvedUser } from "../middleware/auth";
import type { Executor } from "./db";
import { AppError } from "./errors";

export type StaffPermission = (typeof staffPermission.enumValues)[number];

export const STAFF_PERMISSIONS = staffPermission.enumValues;

/**
 * Admins hold every financial permission; receptionists only what an admin granted
 * (read from the database on each call, so changes apply immediately); others none.
 */
export async function staffPermissionsOf(
	executor: Executor,
	user: { id: string; role: string }
): Promise<ReadonlySet<StaffPermission>> {
	if (user.role === "admin") {
		return new Set(STAFF_PERMISSIONS);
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

export const currentStaffPermissions = (c: Context<AppEnv>) =>
	staffPermissionsOf(c.var.deps.db, approvedUser(c));

export const financialForbidden = () =>
	new AppError(403, "FORBIDDEN", "Permission denied");

/** Route guard: the approved user holds at least one of the given financial permissions. */
export const requireFinancial =
	(...anyOf: StaffPermission[]): MiddlewareHandler<AppEnv> =>
	async (c, next) => {
		const held = await currentStaffPermissions(c);
		if (!anyOf.some((permission) => held.has(permission))) {
			throw financialForbidden();
		}
		await next();
	};
