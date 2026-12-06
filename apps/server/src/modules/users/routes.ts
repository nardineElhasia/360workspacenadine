import { Hono } from "hono";
import { z } from "zod";

import type { AppEnv } from "../../context";
import { decodeCursor, pageQuery } from "../../lib/pagination";
import {
	approvedUser,
	currentUser,
	requirePermission,
} from "../../middleware/auth";
import {
	decideApproval,
	getProfile,
	listUsers,
	updateProfile,
} from "./service";

const PHONE_PATTERN = /^\+?[0-9]{7,15}$/;

export const phoneSchema = z
	.string()
	.trim()
	.transform((value) => value.replaceAll(/[\s-]/g, ""))
	.pipe(z.string().regex(PHONE_PATTERN, "Invalid phone number"));

const profileUpdate = z
	.object({
		locale: z.enum(["ar", "en"]).optional(),
		name: z.string().trim().min(2).max(120).optional(),
		phone: phoneSchema.optional(),
	})
	.strict()
	.refine((value) => Object.keys(value).length > 0, "Nothing to update");

const userListQuery = pageQuery.extend({
	approval: z.enum(["pending", "approved", "rejected"]).optional(),
	role: z.enum(["admin", "receptionist", "subscriber"]).optional(),
});

const decisionBody = z
	.object({ reason: z.string().trim().max(500).optional() })
	.strict();

const clientIp = (forwarded: string | undefined) =>
	forwarded?.split(",")[0]?.trim() ?? null;

/** Signed-in user's own account; pending users can read it to see their approval status. */
export const meRoutes = new Hono<AppEnv>()
	.get("/", async (c) => {
		const user = currentUser(c);
		return c.json(await getProfile(c.var.deps, user.id));
	})
	.patch("/", async (c) => {
		const user = approvedUser(c);
		const changes = profileUpdate.parse(await c.req.json());
		return c.json(await updateProfile(c.var.deps, user.id, changes));
	});

export const adminUserRoutes = new Hono<AppEnv>()
	.get("/", requirePermission({ user: ["list"] }), async (c) => {
		const query = userListQuery.parse(c.req.query());
		return c.json(
			await listUsers(c.var.deps, {
				approval: query.approval,
				cursor: decodeCursor(query.cursor),
				limit: query.limit,
				role: query.role,
			})
		);
	})
	.post(
		"/:id/:decision{approve|reject}",
		requirePermission({ user: ["update"] }),
		async (c) => {
			const actor = approvedUser(c);
			const { reason } = decisionBody.parse(
				await c.req.json().catch(() => ({}))
			);
			const updated = await decideApproval(c.var.deps, {
				actorId: actor.id,
				decision:
					c.req.param("decision") === "approve" ? "approved" : "rejected",
				ipAddress: clientIp(c.req.header("x-forwarded-for")),
				reason,
				userId: c.req.param("id"),
			});
			return c.json(updated);
		}
	);
