import { Hono } from "hono";
import { z } from "zod";

import type { AppEnv } from "../../context";
import { FINANCIAL_PERMISSIONS } from "../../lib/financial";
import { clientIp } from "../../lib/request";
import { approvedUser, requirePermission } from "../../middleware/auth";
import { listStaffPermissions, setStaffPermission } from "./service";

const permissionParam = z.enum(FINANCIAL_PERMISSIONS);

/** Admin only (`user:set-role`): receptionists can never grant permissions, not even to themselves. */
export const adminStaffRoutes = new Hono<AppEnv>()
	.use(requirePermission({ user: ["set-role"] }))
	.get("/:id/permissions", async (c) =>
		c.json({
			available: FINANCIAL_PERMISSIONS,
			items: await listStaffPermissions(c.var.deps.db, c.req.param("id")),
		})
	)
	.on(["PUT", "DELETE"], "/:id/permissions/:permission", async (c) => {
		const actor = approvedUser(c);
		const permission = permissionParam.parse(c.req.param("permission"));
		return c.json(
			await setStaffPermission(
				c.var.deps,
				{
					granted: c.req.method === "PUT",
					permission,
					userId: c.req.param("id"),
				},
				{ id: actor.id, ipAddress: clientIp(c) }
			)
		);
	});
