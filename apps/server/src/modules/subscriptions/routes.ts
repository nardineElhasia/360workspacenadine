import { Hono } from "hono";
import { z } from "zod";

import type { AppEnv } from "../../context";
import {
	currentFinancialPermissions,
	financialForbidden,
	requireFinancial,
} from "../../lib/financial";
import { decodeCursor, MAX_PAGE_SIZE, pageQuery } from "../../lib/pagination";
import { clientIp, optionalJson, uuidParam } from "../../lib/request";
import { approvedUser, requirePermission } from "../../middleware/auth";
import {
	adjustCredits,
	changeStatus,
	createSubscription,
	forViewer,
	getSubscriptionDetail,
	listLedger,
	listPayments,
	listSubscriptions,
	myLedger,
	mySubscriptions,
	recordPayment,
	recordUsage,
	renewSubscription,
} from "./service";

const MAX_DIRHAM = 1_000_000_000;
const MAX_CREDIT = 1_000_000;

const creditType = z.enum(["meeting_minutes", "printing_pages"]);
const note = z.string().trim().min(1).max(500);

const createBody = z
	.object({
		planId: z.uuid(),
		startsAt: z.iso.datetime({ offset: true }).pipe(z.coerce.date()).optional(),
		userId: z.string().min(1).max(100),
	})
	.strict();

const renewBody = z.object({ planId: z.uuid().optional() }).strict();

const paymentBody = z
	.object({
		amountDirham: z.number().int().positive().max(MAX_DIRHAM),
		method: z.enum(["cash", "bank_transfer", "card_terminal"]),
		note: note.optional(),
		reference: z.string().trim().min(1).max(120).optional(),
	})
	.strict();

const reasonBody = z.object({ reason: note.optional() }).strict();

const adjustmentBody = z
	.object({
		creditType,
		delta: z
			.number()
			.int()
			.min(-MAX_CREDIT)
			.max(MAX_CREDIT)
			.refine((value) => value !== 0, "delta must not be zero"),
		note,
	})
	.strict();

const usageBody = z
	.object({
		amount: z.number().int().positive().max(MAX_CREDIT),
		creditType,
		note: note.optional(),
		requestId: z.uuid().optional(),
	})
	.strict();

const listQuery = pageQuery.extend({
	status: z
		.enum(["pending_payment", "active", "suspended", "expired", "cancelled"])
		.optional(),
	userId: z.string().min(1).max(100).optional(),
});

const ledgerQuery = z.object({
	before: z.coerce.number().int().positive().optional(),
	limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(50),
});

const paymentQuery = pageQuery.extend({
	from: z.iso.datetime({ offset: true }).pipe(z.coerce.date()).optional(),
	to: z.iso.datetime({ offset: true }).pipe(z.coerce.date()).optional(),
});

const actorOf = (c: Parameters<typeof approvedUser>[0]) => ({
	id: approvedUser(c).id,
	ipAddress: clientIp(c),
});

export const adminSubscriptionRoutes = new Hono<AppEnv>()
	.get("/", requirePermission({ subscription: ["read"] }), async (c) => {
		const query = listQuery.parse(c.req.query());
		return c.json(
			await listSubscriptions(c.var.deps, {
				cursor: decodeCursor(query.cursor),
				limit: query.limit,
				status: query.status,
				userId: query.userId,
			})
		);
	})
	.post("/", requirePermission({ subscription: ["manage"] }), async (c) => {
		const input = createBody.parse(await c.req.json());
		return c.json(await createSubscription(c.var.deps, input, actorOf(c)), 201);
	})
	.get("/:id", requirePermission({ subscription: ["read"] }), async (c) =>
		c.json(
			forViewer(
				await getSubscriptionDetail(
					c.var.deps.db,
					uuidParam(c, "Subscription")
				),
				await currentFinancialPermissions(c)
			)
		)
	)
	.get(
		"/:id/ledger",
		requirePermission({ subscription: ["read"] }),
		async (c) => {
			const page = ledgerQuery.parse(c.req.query());
			await getSubscriptionDetail(c.var.deps.db, uuidParam(c, "Subscription"));
			return c.json(
				await listLedger(c.var.deps.db, uuidParam(c, "Subscription"), page)
			);
		}
	)
	.post(
		"/:id/renew",
		requirePermission({ subscription: ["manage"] }),
		async (c) => {
			const input = renewBody.parse(await optionalJson(c));
			return c.json(
				await renewSubscription(
					c.var.deps,
					uuidParam(c, "Subscription"),
					input,
					actorOf(c)
				),
				201
			);
		}
	)
	.post("/:id/:kind{payments|refunds}", async (c) => {
		const kind = c.req.param("kind") === "payments" ? "payment" : "refund";
		const held = await currentFinancialPermissions(c);
		const mayAct =
			kind === "refund"
				? held.has("payment.refund")
				: held.has("payment.record") || held.has("payment.installment");
		if (!mayAct) {
			throw financialForbidden();
		}
		const input = paymentBody.parse(await c.req.json());
		const detail = await recordPayment(
			c.var.deps,
			uuidParam(c, "Subscription"),
			{ ...input, kind },
			actorOf(c),
			held
		);
		return c.json(forViewer(detail, held), 201);
	})
	.post(
		"/:id/:action{suspend|resume|cancel}",
		requirePermission({ subscription: ["manage"] }),
		async (c) => {
			const { reason } = reasonBody.parse(await optionalJson(c));
			const action = c.req.param("action") as "suspend" | "resume" | "cancel";
			return c.json(
				await changeStatus(
					c.var.deps,
					uuidParam(c, "Subscription"),
					action,
					reason,
					actorOf(c)
				)
			);
		}
	)
	.post(
		"/:id/adjustments",
		requirePermission({ subscription: ["manage"] }),
		async (c) => {
			const input = adjustmentBody.parse(await c.req.json());
			return c.json(
				await adjustCredits(
					c.var.deps,
					uuidParam(c, "Subscription"),
					input,
					actorOf(c)
				),
				201
			);
		}
	)
	.post(
		"/:id/usage",
		requirePermission({ subscription: ["record-usage"] }),
		async (c) => {
			const input = usageBody.parse(await c.req.json());
			const result = await recordUsage(
				c.var.deps,
				uuidParam(c, "Subscription"),
				input,
				actorOf(c)
			);
			return c.json(
				forViewer(result, await currentFinancialPermissions(c)),
				result.replayed ? 200 : 201
			);
		}
	);

export const adminPaymentRoutes = new Hono<AppEnv>().get(
	"/",
	requireFinancial("payment.read"),
	async (c) => {
		const query = paymentQuery.parse(c.req.query());
		return c.json(
			await listPayments(c.var.deps, {
				cursor: decodeCursor(query.cursor),
				from: query.from,
				limit: query.limit,
				to: query.to,
			})
		);
	}
);

/** The signed-in, approved user's own subscriptions and credit history. */
export const mySubscriptionRoutes = new Hono<AppEnv>()
	.get("/", async (c) => {
		const user = approvedUser(c);
		return c.json({ items: await mySubscriptions(c.var.deps, user.id) });
	})
	.get("/:id/ledger", async (c) => {
		const user = approvedUser(c);
		const page = ledgerQuery.parse(c.req.query());
		return c.json(
			await myLedger(c.var.deps, user.id, uuidParam(c, "Subscription"), page)
		);
	});
