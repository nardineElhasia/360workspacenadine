import type { Database } from "@360workspacenadine/db";
import { user } from "@360workspacenadine/db/schema/auth";
import {
	debtExemptions,
	staffDiscountLimits,
} from "@360workspacenadine/db/schema/billing";
import { eq, getTableColumns } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";

import type { AppEnv } from "../../context";
import { withTransaction, writeAudit } from "../../lib/db";
import { AppError, notFound } from "../../lib/errors";
import { clientIp, uuidParam } from "../../lib/request";
import { accountStanding } from "../../lib/standing";
import { approvedUser, requirePermission } from "../../middleware/auth";
import {
	guestQuote,
	listGuestRates,
	publishGuestRate,
	retireGuestRate,
} from "../pricing/service";
import { anonymizeGuests } from "../privacy/service";

const MAX_DIRHAM = 100_000_000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const userIdParam = z.string().min(1).max(100);
const reason = z.string().trim().min(3).max(500);

const actorOf = (c: Parameters<typeof approvedUser>[0]) => ({
	id: approvedUser(c).id,
	ipAddress: clientIp(c),
});

async function audited(
	db: Database,
	entry: Parameters<typeof writeAudit>[1],
	change: (
		tx: Parameters<Parameters<typeof withTransaction>[1]>[0]
	) => Promise<unknown>
) {
	return await withTransaction(db, async (tx) => {
		const result = await change(tx);
		await writeAudit(tx, entry);
		return result;
	});
}

const guestRateBody = z
	.object({
		kind: z.enum(["day_pass", "room_fee"]),
		priceDirham: z.number().int().min(0).max(MAX_DIRHAM),
		spaceId: z.uuid().optional(),
		spaceTypeId: z.uuid().optional(),
		unitMinutes: z.number().int().min(1).max(1440).optional(),
	})
	.strict()
	.refine(
		(b) => !(b.spaceId && b.spaceTypeId),
		"Either a space or a space type"
	)
	.refine(
		(b) => (b.kind === "room_fee") === (b.unitMinutes !== undefined),
		"Room fees need unitMinutes; day passes must not have one"
	);

/** Admin: guest tariffs (history kept), discount ceilings, debt exemptions, guest privacy. */
export const adminPolicyRoutes = new Hono<AppEnv>()
	.get("/guest-rates", requirePermission({ settings: ["manage"] }), async (c) =>
		c.json({
			items: await listGuestRates(
				c.var.deps.db,
				c.req.query("includeRetired") === "true"
			),
		})
	)
	.post(
		"/guest-rates",
		requirePermission({ settings: ["manage"] }),
		async (c) =>
			c.json(
				await publishGuestRate(
					c.var.deps,
					guestRateBody.parse(await c.req.json()),
					actorOf(c)
				),
				201
			)
	)
	.post(
		"/guest-rates/:id/retire",
		requirePermission({ settings: ["manage"] }),
		async (c) =>
			c.json(
				await retireGuestRate(
					c.var.deps,
					uuidParam(c, "Guest tariff"),
					actorOf(c)
				)
			)
	)
	.get(
		"/staff/:id/discount-limit",
		requirePermission({ user: ["set-role"] }),
		async (c) => {
			const userId = userIdParam.parse(c.req.param("id"));
			const [row] = await c.var.deps.db
				.select()
				.from(staffDiscountLimits)
				.where(eq(staffDiscountLimits.userId, userId));
			return c.json({ maxPercent: row?.maxPercent ?? 0, userId });
		}
	)
	.put(
		"/staff/:id/discount-limit",
		requirePermission({ user: ["set-role"] }),
		async (c) => {
			const userId = userIdParam.parse(c.req.param("id"));
			const { maxPercent } = z
				.object({ maxPercent: z.number().int().min(0).max(100) })
				.strict()
				.parse(await c.req.json());
			const actor = actorOf(c);
			await audited(
				c.var.deps.db,
				{
					action: "staff.discount_limit",
					actorId: actor.id,
					data: { maxPercent },
					entityId: userId,
					entityType: "user",
					ipAddress: actor.ipAddress,
				},
				(tx) =>
					tx
						.insert(staffDiscountLimits)
						.values({ maxPercent, updatedBy: actor.id, userId })
						.onConflictDoUpdate({
							set: { maxPercent, updatedAt: new Date(), updatedBy: actor.id },
							target: staffDiscountLimits.userId,
						})
			);
			return c.json({ maxPercent, userId });
		}
	)
	.get(
		"/debt-exemptions",
		requirePermission({ subscription: ["manage"] }),
		async (c) =>
			c.json({
				items: await c.var.deps.db
					.select({ ...getTableColumns(debtExemptions), userName: user.name })
					.from(debtExemptions)
					.leftJoin(user, eq(user.id, debtExemptions.userId)),
			})
	)
	.get(
		"/users/:id/standing",
		requirePermission({ subscription: ["read"] }),
		async (c) =>
			c.json(
				await accountStanding(
					c.var.deps.db,
					userIdParam.parse(c.req.param("id"))
				)
			)
	)
	.put(
		"/debt-exemptions/:userId",
		requirePermission({ subscription: ["manage"] }),
		async (c) => {
			const userId = userIdParam.parse(c.req.param("userId"));
			const body = z
				.object({ expiresAt: z.coerce.date().nullable().optional(), reason })
				.strict()
				.parse(await c.req.json());
			const actor = actorOf(c);
			const values = {
				expiresAt: body.expiresAt ?? null,
				grantedBy: actor.id,
				reason: body.reason,
			};
			await audited(
				c.var.deps.db,
				{
					action: "debt_exemption.grant",
					actorId: actor.id,
					data: body,
					entityId: userId,
					entityType: "user",
					ipAddress: actor.ipAddress,
				},
				(tx) =>
					tx
						.insert(debtExemptions)
						.values({ ...values, userId })
						.onConflictDoUpdate({
							set: { ...values, createdAt: new Date() },
							target: debtExemptions.userId,
						})
			);
			return c.json({ ...values, userId });
		}
	)
	.delete(
		"/debt-exemptions/:userId",
		requirePermission({ subscription: ["manage"] }),
		async (c) => {
			const userId = userIdParam.parse(c.req.param("userId"));
			const actor = actorOf(c);
			const removed = await audited(
				c.var.deps.db,
				{
					action: "debt_exemption.revoke",
					actorId: actor.id,
					entityId: userId,
					entityType: "user",
					ipAddress: actor.ipAddress,
				},
				(tx) =>
					tx
						.delete(debtExemptions)
						.where(eq(debtExemptions.userId, userId))
						.returning({ userId: debtExemptions.userId })
			);
			if ((removed as unknown[]).length === 0) {
				throw notFound("Exemption");
			}
			return c.json({ userId });
		}
	)
	.get(
		"/privacy/guests",
		requirePermission({ settings: ["manage"] }),
		async (c) =>
			c.json(
				await anonymizeGuests(c.var.deps.db, { actorId: null, dryRun: true })
			)
	)
	.post(
		"/privacy/guests/anonymize",
		requirePermission({ settings: ["manage"] }),
		async (c) => {
			const body = z
				.object({ confirm: z.literal(true) })
				.strict()
				.safeParse(await c.req.json().catch(() => ({})));
			if (!body.success) {
				throw new AppError(
					400,
					"VALIDATION",
					"Irreversible: review GET /admin/privacy/guests first, then send {confirm: true}"
				);
			}
			const actor = actorOf(c);
			return c.json(
				await anonymizeGuests(c.var.deps.db, {
					actorId: actor.id,
					dryRun: false,
					ipAddress: actor.ipAddress,
				})
			);
		}
	);

/** Reception: price and availability of a guest booking before confirming it. */
export const receptionQuoteRoutes = new Hono<AppEnv>().get(
	"/guest-quote",
	requirePermission({ booking: ["create-any"] }),
	async (c) => {
		const query = z
			.object({
				date: z.string().regex(DATE).optional(),
				endsAt: z.coerce.date().optional(),
				spaceId: z.uuid(),
				startsAt: z.coerce.date().optional(),
			})
			.parse(c.req.query());
		return c.json(await guestQuote(c.var.deps.db, query));
	}
);
