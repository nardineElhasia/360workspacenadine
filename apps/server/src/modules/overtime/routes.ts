import { Hono } from "hono";
import { z } from "zod";

import type { AppEnv } from "../../context";
import { requireFinancial } from "../../lib/financial";
import { clientIp, uuidParam } from "../../lib/request";
import {
	approvedUser,
	hasPermission,
	requirePermission,
} from "../../middleware/auth";
import {
	listPolicies,
	myAttendance,
	overtimeReport,
	quoteTerms,
	savePolicy,
} from "./service";

const MAX_DIRHAM = 100_000_000;
const MAX_MINUTES = 1440;
const minutes = z.number().int().min(0).max(MAX_MINUTES);

const policyBody = z
	.object({
		autoChargeCapDirham: z
			.number()
			.int()
			.positive()
			.max(MAX_DIRHAM)
			.nullable()
			.optional(),
		autoChargeCapMinutes: z
			.number()
			.int()
			.positive()
			.max(MAX_MINUTES)
			.nullable()
			.optional(),
		graceMinutes: minutes.optional(),
		isActive: z.boolean().optional(),
		maxExtensionMinutes: minutes.positive().nullable().optional(),
		name: z.string().trim().min(1).max(120),
		noticeMinutes: minutes.optional(),
		planId: z.uuid().nullable().optional(),
		priority: z.number().int().min(-1000).max(1000).optional(),
		rateDirhamPerHour: z.number().int().positive().max(MAX_DIRHAM),
		rounding: z.enum(["half_up", "up", "down"]).optional(),
		spaceTypeId: z.uuid().nullable().optional(),
		/** 1 by default; 5, 15, 30 or any custom unit from 1 to 240 minutes. */
		unitMinutes: z.number().int().min(1).max(240).optional(),
	})
	.strict();

/** Automatic billing is never enabled without a cap (money, minutes, or both). */
const hasCap = (b: {
	autoChargeCapDirham?: number | null;
	autoChargeCapMinutes?: number | null;
}) =>
	(b.autoChargeCapDirham ?? null) !== null ||
	(b.autoChargeCapMinutes ?? null) !== null;

const actorOf = (c: Parameters<typeof approvedUser>[0]) => ({
	id: approvedUser(c).id,
	ipAddress: clientIp(c),
});

/** Admin: overtime tariffs (rates per space type and plan, unit, grace, cap, rounding). */
export const adminOvertimeRoutes = new Hono<AppEnv>()
	.get("/policies", requirePermission({ settings: ["manage"] }), async (c) =>
		c.json({ items: await listPolicies(c.var.deps.db) })
	)
	.post("/policies", requirePermission({ settings: ["manage"] }), async (c) =>
		c.json(
			await savePolicy(
				c.var.deps,
				null,
				policyBody
					.refine(
						hasCap,
						"An auto-charge cap (amount, minutes or both) is required"
					)
					.parse(await c.req.json()),
				actorOf(c)
			),
			201
		)
	)
	.patch(
		"/policies/:id",
		requirePermission({ settings: ["manage"] }),
		async (c) =>
			c.json(
				await savePolicy(
					c.var.deps,
					uuidParam(c, "Overtime policy"),
					policyBody
						.partial()
						.refine((b) => Object.keys(b).length > 0, "Nothing to update")
						.parse(await c.req.json()),
					actorOf(c)
				)
			)
	)
	.get("/report", requireFinancial("report.finance"), async (c) => {
		const range = z
			.object({ from: z.coerce.date(), to: z.coerce.date() })
			.refine((r) => r.to > r.from, "to must be after from")
			.parse(c.req.query());
		return c.json(await overtimeReport(c.var.deps.db, range));
	});

/** Tariff that a booking would freeze now (shown before confirming); staff may quote for a member. */
export const overtimeQuoteRoutes = new Hono<AppEnv>().get(
	"/:id/overtime-terms",
	async (c) => {
		const viewer = approvedUser(c);
		const { userId } = z
			.object({ userId: z.string().min(1).max(100).optional() })
			.parse(c.req.query());
		const staff = hasPermission(viewer.role, { booking: ["read-any"] });
		return c.json(
			await quoteTerms(
				c.var.deps.db,
				uuidParam(c, "Space"),
				staff ? (userId ?? null) : viewer.id
			)
		);
	}
);

/** Live presence and overtime counter of the signed-in person (server time included). */
export const myAttendanceRoutes = new Hono<AppEnv>().get("/", async (c) =>
	c.json(await myAttendance(c.var.deps.db, approvedUser(c).id))
);
