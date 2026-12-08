import { normalizeLibyanPhone } from "@360workspacenadine/auth/validation";
import { user } from "@360workspacenadine/db/schema/auth";
import { and, desc, eq, ilike, inArray, lt, or } from "drizzle-orm";

import type { AppDeps } from "../../context";
import { notify, writeAudit } from "../../lib/db";
import { AppError, notFound } from "../../lib/errors";
import { type Cursor, toPage } from "../../lib/pagination";

/** LIKE wildcards in a search term are matched literally. */
const LIKE_SPECIAL = /[%_\\]/g;

export type ApprovalStatus = "pending" | "approved" | "rejected";

export const publicUserColumns = {
	approvalStatus: user.approvalStatus,
	banned: user.banned,
	createdAt: user.createdAt,
	email: user.email,
	id: user.id,
	locale: user.locale,
	name: user.name,
	phone: user.phone,
	role: user.role,
};

export async function listUsers(
	{ db }: AppDeps,
	filter: {
		approval?: ApprovalStatus;
		cursor: Cursor | null;
		limit: number;
		q?: string;
		role?: string;
	}
) {
	const pattern = filter.q
		? `%${filter.q.replaceAll(LIKE_SPECIAL, (m) => `\\${m}`)}%`
		: null;
	// "0912345678" finds the stored "+218912345678".
	const phoneQuery = filter.q ? normalizeLibyanPhone(filter.q) : null;
	const conditions = [
		pattern
			? or(
					ilike(user.name, pattern),
					ilike(user.email, pattern),
					ilike(user.phone, pattern),
					phoneQuery ? eq(user.phone, phoneQuery) : undefined
				)
			: undefined,
		filter.approval ? eq(user.approvalStatus, filter.approval) : undefined,
		filter.role ? eq(user.role, filter.role) : undefined,
		filter.cursor
			? or(
					lt(user.createdAt, filter.cursor.createdAt),
					and(
						eq(user.createdAt, filter.cursor.createdAt),
						lt(user.id, filter.cursor.id)
					)
				)
			: undefined,
	];
	const rows = await db
		.select(publicUserColumns)
		.from(user)
		.where(and(...conditions))
		.orderBy(desc(user.createdAt), desc(user.id))
		.limit(filter.limit + 1);
	return toPage(rows, filter.limit);
}

const ALLOWED_FROM: Record<"approved" | "rejected", ApprovalStatus[]> = {
	approved: ["pending", "rejected"],
	rejected: ["pending"],
};

/** Approves or rejects a self-registered account; notifies the user and audits the change. */
export async function decideApproval(
	{ db }: AppDeps,
	input: {
		actorId: string;
		decision: "approved" | "rejected";
		ipAddress: string | null;
		reason?: string;
		userId: string;
	}
) {
	return await db.transaction(async (tx) => {
		const [updated] = await tx
			.update(user)
			.set({ approvalStatus: input.decision })
			.where(
				and(
					eq(user.id, input.userId),
					inArray(user.approvalStatus, ALLOWED_FROM[input.decision])
				)
			)
			.returning(publicUserColumns);
		if (!updated) {
			const [existing] = await tx
				.select({ approvalStatus: user.approvalStatus })
				.from(user)
				.where(eq(user.id, input.userId));
			if (!existing) {
				throw notFound("User");
			}
			throw new AppError(
				409,
				"CONFLICT",
				`Account is already ${existing.approvalStatus}`
			);
		}
		await notify(
			tx,
			input.userId,
			input.decision === "approved" ? "account_approved" : "account_rejected",
			input.reason ? { reason: input.reason } : {}
		);
		await writeAudit(tx, {
			action: `user.${input.decision === "approved" ? "approve" : "reject"}`,
			actorId: input.actorId,
			data: input.reason ? { reason: input.reason } : undefined,
			entityId: input.userId,
			entityType: "user",
			ipAddress: input.ipAddress,
		});
		return updated;
	});
}

export async function getProfile({ db }: AppDeps, userId: string) {
	const [row] = await db
		.select(publicUserColumns)
		.from(user)
		.where(eq(user.id, userId));
	if (!row) {
		throw notFound("User");
	}
	return row;
}

export async function updateProfile(
	{ db }: AppDeps,
	userId: string,
	changes: { locale?: "ar" | "en"; name?: string; phone?: string }
) {
	const [row] = await db
		.update(user)
		.set(changes)
		.where(eq(user.id, userId))
		.returning(publicUserColumns);
	if (!row) {
		throw notFound("User");
	}
	return row;
}
