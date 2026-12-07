import { user } from "@360workspacenadine/db/schema/auth";
import { staffPermissions } from "@360workspacenadine/db/schema/system";
import { and, asc, eq } from "drizzle-orm";

import type { AppDeps } from "../../context";
import { type Executor, withTransaction, writeAudit } from "../../lib/db";
import { AppError, notFound } from "../../lib/errors";
import type { FinancialPermission } from "../../lib/financial";

async function requireReceptionist(executor: Executor, userId: string) {
	const [row] = await executor
		.select({ role: user.role })
		.from(user)
		.where(eq(user.id, userId))
		.for("update");
	if (!row) {
		throw notFound("User");
	}
	if (row.role !== "receptionist") {
		throw new AppError(
			409,
			"CONFLICT",
			"Financial permissions apply to receptionists only"
		);
	}
}

export async function listStaffPermissions(executor: Executor, userId: string) {
	return await executor
		.select({
			grantedAt: staffPermissions.grantedAt,
			grantedBy: staffPermissions.grantedBy,
			permission: staffPermissions.permission,
		})
		.from(staffPermissions)
		.where(eq(staffPermissions.userId, userId))
		.orderBy(asc(staffPermissions.permission));
}

/** Grants or revokes one permission; idempotent, audited only when something changed. */
export async function setStaffPermission(
	{ db }: AppDeps,
	input: {
		granted: boolean;
		permission: FinancialPermission;
		userId: string;
	},
	actor: { id: string; ipAddress: string | null }
) {
	return await withTransaction(db, async (tx) => {
		await requireReceptionist(tx, input.userId);
		const changed = input.granted
			? await tx
					.insert(staffPermissions)
					.values({
						grantedBy: actor.id,
						permission: input.permission,
						userId: input.userId,
					})
					.onConflictDoNothing()
					.returning({ permission: staffPermissions.permission })
			: await tx
					.delete(staffPermissions)
					.where(
						and(
							eq(staffPermissions.userId, input.userId),
							eq(staffPermissions.permission, input.permission)
						)
					)
					.returning({ permission: staffPermissions.permission });
		if (changed.length > 0) {
			await writeAudit(tx, {
				action: input.granted
					? "staff.permission.grant"
					: "staff.permission.revoke",
				actorId: actor.id,
				data: { permission: input.permission },
				entityId: input.userId,
				entityType: "user",
				ipAddress: actor.ipAddress,
			});
		}
		return { items: await listStaffPermissions(tx, input.userId) };
	});
}
