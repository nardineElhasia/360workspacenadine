import { sql } from "drizzle-orm";
import { Hono } from "hono";

import type { AppEnv } from "../../context";

export const healthRoutes = new Hono<AppEnv>().get("/", async (c) => {
	try {
		await c.var.deps.db.execute(sql`select 1`);
		return c.json({ database: "up", status: "ok" });
	} catch {
		return c.json({ database: "down", status: "degraded" }, 503);
	}
});
