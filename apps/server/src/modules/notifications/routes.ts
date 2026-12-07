import { notifications } from "@360workspacenadine/db/schema/system";
import { and, desc, eq, inArray, isNull, lt, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";

import type { AppEnv } from "../../context";
import { notFound } from "../../lib/errors";
import { uuidParam } from "../../lib/request";
import { approvedUser } from "../../middleware/auth";

const PAGE = 50;

/**
 * In-app notifications. A row is created by the business event (once, by dedupe key);
 * `delivered_at` is set when the person's app first fetches it; `read_at` when opened.
 */
export const myNotificationRoutes = new Hono<AppEnv>()
	.get("/", async (c) => {
		const userId = approvedUser(c).id;
		const { before, unread } = z
			.object({
				before: z.coerce.date().optional(),
				unread: z.enum(["true", "false"]).optional(),
			})
			.parse(c.req.query());
		const rows = await c.var.deps.db
			.select()
			.from(notifications)
			.where(
				and(
					eq(notifications.userId, userId),
					unread === "true" ? isNull(notifications.readAt) : undefined,
					before ? lt(notifications.createdAt, before) : undefined
				)
			)
			.orderBy(desc(notifications.createdAt))
			.limit(PAGE);
		const undelivered = rows.filter((row) => !row.deliveredAt).map((r) => r.id);
		if (undelivered.length > 0) {
			await c.var.deps.db
				.update(notifications)
				.set({ deliveredAt: new Date() })
				.where(
					and(
						inArray(notifications.id, undelivered),
						isNull(notifications.deliveredAt)
					)
				);
		}
		return c.json({ items: rows, serverTime: new Date() });
	})
	.post("/:id/read", async (c) => {
		const [row] = await c.var.deps.db
			.update(notifications)
			.set({ readAt: sql`coalesce(${notifications.readAt}, now())` })
			.where(
				and(
					eq(notifications.id, uuidParam(c, "Notification")),
					eq(notifications.userId, approvedUser(c).id)
				)
			)
			.returning({ id: notifications.id, readAt: notifications.readAt });
		if (!row) {
			throw notFound("Notification");
		}
		return c.json(row);
	});
