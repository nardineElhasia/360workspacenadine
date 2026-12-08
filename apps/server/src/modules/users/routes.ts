import {
	libyanPhoneSchema,
	personNameSchema,
} from "@360workspacenadine/auth/validation";
import { Hono } from "hono";
import { z } from "zod";

import type { AppEnv } from "../../context";
import { decodeCursor, pageQuery } from "../../lib/pagination";
import { clientIp, optionalJson } from "../../lib/request";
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

/** Libyan mobile, normalized to +2189XXXXXXXX (shared rule, also a database check). */
export const phoneSchema = libyanPhoneSchema;

const profileUpdate = z
	.object({
		locale: z.enum(["ar", "en"]).optional(),
		name: personNameSchema.optional(),
		phone: phoneSchema.optional(),
	})
	.strict()
	.refine((value) => Object.keys(value).length > 0, "Nothing to update");

const userListQuery = pageQuery.extend({
	approval: z.enum(["pending", "approved", "rejected"]).optional(),
	q: z.string().trim().min(1).max(100).optional(),
	role: z.enum(["admin", "receptionist", "subscriber"]).optional(),
});

const decisionBody = z
	.object({ reason: z.string().trim().max(500).optional() })
	.strict();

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
				q: query.q,
				role: query.role,
			})
		);
	})
	.post(
		"/:id/:decision{approve|reject}",
		requirePermission({ user: ["update"] }),
		async (c) => {
			const actor = approvedUser(c);
			const { reason } = decisionBody.parse(await optionalJson(c));
			const updated = await decideApproval(c.var.deps, {
				actorId: actor.id,
				decision:
					c.req.param("decision") === "approve" ? "approved" : "rejected",
				ipAddress: clientIp(c),
				reason,
				userId: c.req.param("id"),
			});
			return c.json(updated);
		}
	);
