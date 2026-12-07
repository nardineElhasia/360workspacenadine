import { visits } from "@360workspacenadine/db/schema/access";
import { and, asc, isNotNull, isNull } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";

import type { AppEnv } from "../../context";
import { authenticateDevice } from "../../lib/device-auth";
import { AppError } from "../../lib/errors";
import { currentStaffPermissions, requireFinancial } from "../../lib/financial";
import { clientIp, uuidParam } from "../../lib/request";
import { approvedUser, requirePermission } from "../../middleware/auth";
import { occupancy } from "../overtime/service";
import {
	applyFinancialCorrection,
	correctAttendance,
	listCorrections,
	listOfflineOperations,
	pendingFinancialCorrections,
	resolveOfflineOperation,
	type StaffActor,
	syncOfflineOperation,
} from "./service";

const MAX_BATCH = 100;
const reason = z.string().trim().min(3).max(500);

const correctionBody = z
	.object({
		field: z.enum(["checked_in_at", "checked_out_at"]),
		reason,
		target: z.enum(["visit", "booking"]),
		targetId: z.uuid(),
		value: z.coerce.date(),
	})
	.strict();

const offlineOperation = z
	.object({
		guestId: z.uuid().optional(),
		id: z.uuid(),
		kind: z.enum(["entry", "exit"]),
		occurredAt: z.coerce.date(),
		userId: z.string().min(1).max(100).optional(),
	})
	.strict()
	.refine(
		(op) => (op.userId === undefined) !== (op.guestId === undefined),
		"Exactly one of userId or guestId"
	);

const syncBody = z
	.object({ operations: z.array(offlineOperation).min(1).max(MAX_BATCH) })
	.strict();

const staffActor = async (
	c: Parameters<typeof approvedUser>[0]
): Promise<StaffActor> => ({
	id: approvedUser(c).id,
	ipAddress: clientIp(c),
	permissions: await currentStaffPermissions(c),
});

/** Reception: occupancy board, attendance corrections, offline synchronisation. */
export const receptionAttendanceRoutes = new Hono<AppEnv>()
	.get("/occupancy", requirePermission({ attendance: ["read"] }), async (c) => {
		const held = await currentStaffPermissions(c);
		return c.json(await occupancy(c.var.deps.db, held.has("payment.read")));
	})
	/** Visits still open after closing time (flagged by the job), for an approved departure. */
	.get("/open-visits", requirePermission({ attendance: ["read"] }), async (c) =>
		c.json({
			items: await c.var.deps.db
				.select()
				.from(visits)
				.where(
					and(
						isNull(visits.checkedOutAt),
						c.req.query("flagged") === "true"
							? isNotNull(visits.reviewFlaggedAt)
							: undefined
					)
				)
				.orderBy(asc(visits.checkedInAt))
				.limit(500),
		})
	)
	.post(
		"/attendance/corrections",
		requireFinancial("attendance.correct_entry", "attendance.correct_exit"),
		async (c) =>
			c.json(
				await correctAttendance(
					c.var.deps,
					correctionBody.parse(await c.req.json()),
					await staffActor(c)
				),
				201
			)
	)
	.get(
		"/attendance/corrections",
		requirePermission({ attendance: ["read"] }),
		async (c) =>
			c.json({
				items: await listCorrections(
					c.var.deps.db,
					z
						.object({
							bookingId: z.uuid().optional(),
							visitId: z.uuid().optional(),
						})
						.parse(c.req.query())
				),
			})
	)
	.get(
		"/attendance/corrections/pending-financial",
		requireFinancial("charge.adjust"),
		async (c) =>
			c.json({ items: await pendingFinancialCorrections(c.var.deps.db) })
	)
	.post(
		"/attendance/corrections/:id/apply-financial",
		requireFinancial("charge.adjust"),
		async (c) => {
			const id = z.coerce
				.number()
				.int()
				.positive()
				.safeParse(c.req.param("id"));
			if (!id.success) {
				throw new AppError(404, "NOT_FOUND", "Correction not found");
			}
			return c.json(
				await applyFinancialCorrection(c.var.deps, id.data, await staffActor(c))
			);
		}
	)
	/**
	 * Offline queue upload: needs both an approved reception device (`X-Device-Key`) and a
	 * signed-in staff member allowed to record entries and exits.
	 */
	.post(
		"/offline/sync",
		requirePermission({ attendance: ["check-in", "check-out"] }),
		async (c) => {
			const { device, point } = await authenticateDevice(c);
			if (device.kind !== "reception_scanner") {
				throw new AppError(
					403,
					"FORBIDDEN",
					"Only an approved reception device can upload offline operations"
				);
			}
			const { operations } = syncBody.parse(await c.req.json());
			const staffId = approvedUser(c).id;
			const results: unknown[] = [];
			for (const op of operations) {
				// biome-ignore lint/performance/noAwaitInLoops: operations apply in recorded order, one transaction each.
				const row = await syncOfflineOperation(c.var.deps, op, {
					deviceId: device.id,
					pointId: point?.id ?? null,
					staffId,
				});
				results.push({
					duplicate: row.duplicate,
					id: row.id,
					reviewReason: row.reviewReason,
					status: row.status,
					visitId: row.visitId,
				});
			}
			return c.json({ results, serverTime: new Date() });
		}
	)
	.get("/offline", requireFinancial("attendance.review"), async (c) => {
		const { status } = z
			.object({ status: z.enum(["applied", "review", "rejected"]).optional() })
			.parse(c.req.query());
		return c.json({
			items: await listOfflineOperations(c.var.deps.db, status),
		});
	})
	.post(
		"/offline/:id/resolve",
		requireFinancial("attendance.review"),
		async (c) => {
			const body = z
				.object({ action: z.enum(["apply", "reject"]), resolution: reason })
				.strict()
				.parse(await c.req.json());
			return c.json(
				await resolveOfflineOperation(
					c.var.deps,
					uuidParam(c, "Offline operation"),
					body,
					await staffActor(c)
				)
			);
		}
	);
