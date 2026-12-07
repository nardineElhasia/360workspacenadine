import { Hono } from "hono";
import { z } from "zod";

import type { AppEnv } from "../../context";
import { clientIp, uuidParam } from "../../lib/request";
import {
	approvedUser,
	hasPermission,
	requirePermission,
} from "../../middleware/auth";
import { createPlan, getPlan, listPlans, updatePlan } from "./service";

const MAX_DIRHAM = 1_000_000_000;
const code = z
	.string()
	.trim()
	.regex(/^[a-z0-9][a-z0-9-]{1,39}$/, "Lowercase letters, digits and dashes");
const positiveOrNull = z.number().int().positive().max(100_000).nullable();

export const planCreditSchema = z
	.object({
		amount: z.number().int().positive().max(1_000_000),
		creditType: z.enum(["meeting_minutes", "printing_pages"]),
		renewal: z.enum(["once", "monthly"]).default("monthly"),
		rollover: z.enum(["none", "limited", "full"]).default("none"),
		rolloverMax: positiveOrNull.default(null),
		rolloverValidDays: positiveOrNull.default(null),
	})
	.strict()
	.refine(
		(credit) =>
			(credit.rollover === "limited") === (credit.rolloverMax !== null),
		{ message: "rolloverMax is required for, and only for, limited rollover" }
	)
	.refine(
		(credit) => credit.rolloverValidDays === null || credit.rollover !== "none",
		{ message: "rolloverValidDays needs a rollover policy" }
	);

const planFields = {
	billingUnit: z.enum(["day", "month"]),
	code,
	credits: z
		.array(planCreditSchema)
		.max(2)
		.refine(
			(credits) =>
				new Set(credits.map((credit) => credit.creditType)).size ===
				credits.length,
			"Each credit type at most once"
		),
	descriptionAr: z.string().trim().max(1000).nullable(),
	descriptionEn: z.string().trim().max(1000).nullable(),
	durationDays: z.number().int().positive().max(3660),
	internetMbps: z.number().int().min(0).max(100_000).nullable(),
	isActive: z.boolean(),
	maxActiveBookings: positiveOrNull,
	maxAdvanceDays: z.number().int().min(0).max(3660).nullable(),
	nameAr: z.string().trim().min(1).max(120),
	nameEn: z.string().trim().min(1).max(120),
	priceDirham: z.number().int().min(0).max(MAX_DIRHAM),
	sortOrder: z.number().int().min(0).max(10_000),
};

const createBody = z
	.object({
		...planFields,
		credits: planFields.credits.default([]),
		descriptionAr: planFields.descriptionAr.default(null),
		descriptionEn: planFields.descriptionEn.default(null),
		internetMbps: planFields.internetMbps.default(null),
		isActive: planFields.isActive.default(true),
		maxActiveBookings: planFields.maxActiveBookings.default(null),
		maxAdvanceDays: planFields.maxAdvanceDays.default(null),
		sortOrder: planFields.sortOrder.default(0),
	})
	.strict();

const updateBody = z
	.object(planFields)
	.partial()
	.strict()
	.refine((value) => Object.keys(value).length > 0, "Nothing to update");

const listQuery = z.object({
	includeInactive: z
		.enum(["true", "false"])
		.default("false")
		.transform((value) => value === "true"),
});

/** Plans on sale (any approved user); staff with plan:manage may include inactive ones. */
export const planRoutes = new Hono<AppEnv>()
	.get("/", requirePermission({ plan: ["read"] }), async (c) => {
		const { includeInactive } = listQuery.parse(c.req.query());
		const user = approvedUser(c);
		const canManage =
			includeInactive && hasPermission(user.role, { plan: ["manage"] });
		return c.json({ items: await listPlans(c.var.deps, canManage) });
	})
	.get("/:id", requirePermission({ plan: ["read"] }), async (c) => {
		const plan = await getPlan(c.var.deps.db, uuidParam(c, "Plan"));
		return c.json(plan);
	});

export const adminPlanRoutes = new Hono<AppEnv>()
	.post("/", requirePermission({ plan: ["manage"] }), async (c) => {
		const actor = approvedUser(c);
		const input = createBody.parse(await c.req.json());
		const plan = await createPlan(c.var.deps, input, {
			id: actor.id,
			ipAddress: clientIp(c),
		});
		return c.json(plan, 201);
	})
	.patch("/:id", requirePermission({ plan: ["manage"] }), async (c) => {
		const actor = approvedUser(c);
		const changes = updateBody.parse(await c.req.json());
		return c.json(
			await updatePlan(c.var.deps, uuidParam(c, "Plan"), changes, {
				id: actor.id,
				ipAddress: clientIp(c),
			})
		);
	});
