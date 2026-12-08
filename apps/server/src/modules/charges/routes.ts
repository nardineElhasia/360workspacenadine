import { Hono } from "hono";
import { z } from "zod";

import type { AppEnv } from "../../context";
import { currentStaffPermissions, requireFinancial } from "../../lib/financial";
import { clientIp, optionalJson, uuidParam } from "../../lib/request";
import { accountStanding } from "../../lib/standing";
import { approvedUser } from "../../middleware/auth";
import {
	adjustCharge,
	approveCharge,
	type ChargeActor,
	getCharge,
	listCharges,
	recordChargePayment,
} from "./service";

const MAX_DIRHAM = 100_000_000;
const amount = z.number().int().positive().max(MAX_DIRHAM);
const reason = z.string().trim().min(3).max(500);

const listQuery = z.object({
	guestId: z.uuid().optional(),
	state: z.enum(["open", "settled", "review"]).optional(),
	userId: z.string().min(1).max(100).optional(),
});

const paymentBody = z
	.object({
		amountDirham: amount,
		method: z.enum(["cash", "bank_transfer", "card_terminal"]),
		note: z.string().trim().max(500).optional(),
		reference: z.string().trim().min(1).max(120).optional(),
	})
	.strict();

const adjustmentBody = z.discriminatedUnion("kind", [
	z
		.object({
			amountDirham: amount,
			idempotencyKey: z.uuid().optional(),
			kind: z.enum(["discount", "waiver"]),
			reason,
		})
		.strict(),
	z
		.object({
			amountDirham: z
				.number()
				.int()
				.min(-MAX_DIRHAM)
				.max(MAX_DIRHAM)
				.refine((value) => value !== 0, "Must not be zero"),
			idempotencyKey: z.uuid().optional(),
			kind: z.literal("correction"),
			reason,
		})
		.strict(),
]);

const chargeActor = async (
	c: Parameters<typeof approvedUser>[0]
): Promise<ChargeActor> => {
	const user = approvedUser(c);
	return {
		id: user.id,
		ipAddress: clientIp(c),
		isAdmin: user.role === "admin",
		permissions: await currentStaffPermissions(c),
	};
};

/** Staff: receivables. Reading needs `payment.read`; every action checks its own permission. */
export const adminChargeRoutes = new Hono<AppEnv>()
	.get("/", requireFinancial("payment.read"), async (c) =>
		c.json({
			items: await listCharges(c.var.deps.db, listQuery.parse(c.req.query())),
		})
	)
	.get("/:id", requireFinancial("payment.read"), async (c) =>
		c.json(await getCharge(c.var.deps.db, uuidParam(c, "Charge")))
	)
	// Coarse guard first (401/403 before the body is read); the service checks the exact permission.
	.post(
		"/:id/:kind{payments|refunds}",
		requireFinancial("payment.record", "payment.installment", "payment.refund"),
		async (c) => {
			const input = paymentBody.parse(await c.req.json());
			return c.json(
				await recordChargePayment(
					c.var.deps,
					uuidParam(c, "Charge"),
					{
						...input,
						kind: c.req.param("kind") === "payments" ? "payment" : "refund",
					},
					await chargeActor(c)
				),
				201
			);
		}
	)
	.post(
		"/:id/adjustments",
		requireFinancial("charge.adjust", "charge.discount", "charge.waive"),
		async (c) => {
			const input = adjustmentBody.parse(await c.req.json());
			return c.json(
				await adjustCharge(
					c.var.deps,
					uuidParam(c, "Charge"),
					input,
					await chargeActor(c)
				),
				201
			);
		}
	)
	.post("/:id/approve", requireFinancial("charge.approve"), async (c) => {
		const body = z
			.object({ reason: reason.optional() })
			.strict()
			.parse(await optionalJson(c));
		return c.json(
			await approveCharge(
				c.var.deps,
				uuidParam(c, "Charge"),
				body.reason,
				await chargeActor(c)
			)
		);
	});

/** The signed-in person's own receivables (always visible to their owner). */
export const myChargeRoutes = new Hono<AppEnv>()
	.get("/", async (c) => {
		const userId = approvedUser(c).id;
		return c.json({
			items: await listCharges(c.var.deps.db, { userId }),
			// Why something is restricted and what must be paid (exit is never restricted).
			standing: await accountStanding(c.var.deps.db, userId),
		});
	})
	.get("/:id", async (c) =>
		c.json(
			await getCharge(c.var.deps.db, uuidParam(c, "Charge"), approvedUser(c).id)
		)
	);
