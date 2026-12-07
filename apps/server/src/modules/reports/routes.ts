import { payments } from "@360workspacenadine/db/schema/billing";
import { and, gte, lt, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";

import type { AppEnv } from "../../context";
import { requireFinancial } from "../../lib/financial";

const DAY_MS = 86_400_000;
const MAX_RANGE_DAYS = 366;

const rangeQuery = z
	.object({
		from: z.iso.datetime({ offset: true }).pipe(z.coerce.date()),
		to: z.iso.datetime({ offset: true }).pipe(z.coerce.date()),
	})
	.refine((range) => range.to > range.from, "to must be after from")
	.refine(
		(range) =>
			range.to.getTime() - range.from.getTime() <= MAX_RANGE_DAYS * DAY_MS,
		"Range is limited to one year"
	);

/** Financial summary: money received and refunded per method in [from, to). */
export const financeReportRoutes = new Hono<AppEnv>().get(
	"/finance",
	requireFinancial("report.finance"),
	async (c) => {
		const { from, to } = rangeQuery.parse(c.req.query());
		const rows = await c.var.deps.db
			.select({
				count: sql<number>`count(*)::int`,
				kind: payments.kind,
				method: payments.method,
				totalDirham: sql<number>`sum(${payments.amountDirham})::int`,
			})
			.from(payments)
			.where(and(gte(payments.receivedAt, from), lt(payments.receivedAt, to)))
			.groupBy(payments.kind, payments.method)
			.orderBy(payments.kind, payments.method);
		const total = (kind: "payment" | "refund") =>
			rows
				.filter((row) => row.kind === kind)
				.reduce((sum, row) => sum + row.totalDirham, 0);
		return c.json({
			byMethod: rows,
			from,
			netDirham: total("payment") - total("refund"),
			receivedDirham: total("payment"),
			refundedDirham: total("refund"),
			to,
		});
	}
);
