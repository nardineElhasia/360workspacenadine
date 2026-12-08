import {
	emailSchema,
	personNameSchema,
} from "@360workspacenadine/auth/validation";
import { Hono } from "hono";
import { z } from "zod";

import type { AppEnv } from "../../context";
import { AppError } from "../../lib/errors";
import { currentStaffPermissions } from "../../lib/financial";
import { clientIp, optionalJson, uuidParam } from "../../lib/request";
import { DAY_MS } from "../../lib/time";
import { approvedUser, requirePermission } from "../../middleware/auth";
import { phoneSchema } from "../users/routes";
import { checkIn, checkOut, extendBooking } from "./presence";
import {
	type Actor,
	cancelBooking,
	createBooking,
	createGuest,
	listBookings,
	rescheduleBooking,
	searchGuests,
} from "./service";

const MAX_RANGE_DAYS = 62;
const MAX_DIRHAM = 1_000_000_000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const instant = z.iso.datetime({ offset: true }).pipe(z.coerce.date());

const period = {
	date: z.string().regex(DATE, "date must be YYYY-MM-DD").optional(),
	endsAt: instant.optional(),
	startsAt: instant.optional(),
};

const selfBody = z.object({ ...period, spaceId: z.uuid() }).strict();
const rescheduleBody = z
	.object({ ...period, spaceId: z.uuid().optional() })
	.strict();
const cancelBody = z
	.object({ reason: z.string().trim().min(1).max(500).optional() })
	.strict();

const receptionBody = z
	.object({
		...period,
		discountDirham: z.number().int().positive().max(MAX_DIRHAM).optional(),
		discountReason: z.string().trim().min(3).max(500).optional(),
		guestId: z.uuid().optional(),
		payment: z
			.object({
				amountDirham: z.number().int().positive().max(MAX_DIRHAM),
				method: z.enum(["cash", "bank_transfer", "card_terminal"]),
				reference: z.string().trim().min(1).max(120).optional(),
			})
			.strict()
			.optional(),
		spaceId: z.uuid(),
		userId: z.string().min(1).max(100).optional(),
	})
	.strict()
	.refine(
		(body) => (body.userId === undefined) !== (body.guestId === undefined),
		"Exactly one of userId or guestId"
	)
	.refine(
		(body) =>
			(body.payment === undefined && body.discountDirham === undefined) ||
			body.guestId !== undefined,
		"Guest payments and discounts are for guest bookings; members pay via subscriptions"
	);

const rangeQuery = z
	.object({
		from: instant,
		guestId: z.uuid().optional(),
		spaceId: z.uuid().optional(),
		status: z
			.enum([
				"confirmed",
				"checked_in",
				"completed",
				"cancelled",
				"expired",
				"no_show",
			])
			.optional(),
		to: instant,
		userId: z.string().min(1).max(100).optional(),
	})
	.refine((q) => q.to > q.from, "to must be after from")
	.refine(
		(q) => q.to.getTime() - q.from.getTime() <= MAX_RANGE_DAYS * DAY_MS,
		`Range is limited to ${MAX_RANGE_DAYS} days`
	);

const guestBody = z
	.object({
		email: emailSchema.optional(),
		fullName: personNameSchema,
		notes: z.string().trim().max(500).optional(),
		phone: phoneSchema.optional(),
	})
	.strict();

const MAX_EXTENSION_MINUTES = 720;
const extendBody = z
	.object({
		minutes: z.number().int().positive().max(MAX_EXTENSION_MINUTES),
	})
	.strict();

const actorOf = (
	c: Parameters<typeof approvedUser>[0],
	staff: boolean
): Actor => ({
	id: approvedUser(c).id,
	ipAddress: clientIp(c),
	staff,
});

/** The signed-in subscriber's own bookings (self-service rules: deadlines, plan limits). */
export const bookingRoutes = new Hono<AppEnv>()
	.get("/", requirePermission({ booking: ["read-own"] }), async (c) => {
		const query = rangeQuery.parse(c.req.query());
		return c.json({
			items: await listBookings(c.var.deps, {
				...query,
				guestId: undefined,
				userId: approvedUser(c).id,
			}),
		});
	})
	.post("/", requirePermission({ booking: ["create-own"] }), async (c) => {
		const input = selfBody.parse(await c.req.json());
		const actor = actorOf(c, false);
		return c.json(
			await createBooking(c.var.deps, { ...input, userId: actor.id }, actor),
			201
		);
	})
	.post(
		"/:id/cancel",
		requirePermission({ booking: ["cancel-own"] }),
		async (c) => {
			const { reason } = cancelBody.parse(await optionalJson(c));
			return c.json(
				await cancelBooking(
					c.var.deps,
					uuidParam(c, "Booking"),
					reason,
					actorOf(c, false)
				)
			);
		}
	)
	.post(
		"/:id/:action{check-in|check-out}",
		requirePermission({ booking: ["read-own"] }),
		async (c) => {
			const id = uuidParam(c, "Booking");
			const actor = actorOf(c, false);
			return c.json(
				c.req.param("action") === "check-in"
					? await checkIn(c.var.deps, id, actor)
					: await checkOut(c.var.deps, id, actor)
			);
		}
	)
	.post(
		"/:id/extend",
		requirePermission({ booking: ["create-own"] }),
		async (c) => {
			const { minutes } = extendBody.parse(await c.req.json());
			return c.json(
				await extendBooking(
					c.var.deps,
					uuidParam(c, "Booking"),
					minutes,
					actorOf(c, false)
				)
			);
		}
	)
	.post(
		"/:id/reschedule",
		requirePermission({ booking: ["create-own", "cancel-own"] }),
		async (c) => {
			const input = rescheduleBody.parse(await c.req.json());
			return c.json(
				await rescheduleBooking(
					c.var.deps,
					uuidParam(c, "Booking"),
					input,
					actorOf(c, false)
				),
				201
			);
		}
	);

/** Reception desk: bookings for members and walk-in guests (staff rules). */
export const receptionRoutes = new Hono<AppEnv>()
	.get("/bookings", requirePermission({ booking: ["read-any"] }), async (c) => {
		const query = rangeQuery.parse(c.req.query());
		return c.json({ items: await listBookings(c.var.deps, query) });
	})
	.post(
		"/bookings",
		requirePermission({ booking: ["create-any"] }),
		async (c) => {
			const input = receptionBody.parse(await c.req.json());
			const actor = {
				...actorOf(c, true),
				isAdmin: approvedUser(c).role === "admin",
				permissions: await currentStaffPermissions(c),
			};
			return c.json(await createBooking(c.var.deps, input, actor), 201);
		}
	)
	.post(
		"/bookings/:id/cancel",
		requirePermission({ booking: ["cancel-any"] }),
		async (c) => {
			const { reason } = cancelBody.parse(await optionalJson(c));
			return c.json(
				await cancelBooking(
					c.var.deps,
					uuidParam(c, "Booking"),
					reason,
					actorOf(c, true)
				)
			);
		}
	)
	.post(
		"/bookings/:id/:action{check-in|check-out|vacate}",
		requirePermission({ attendance: ["check-in", "check-out"] }),
		async (c) => {
			const id = uuidParam(c, "Booking");
			const actor = actorOf(c, true);
			const action = c.req.param("action");
			return c.json(
				action === "check-in"
					? await checkIn(c.var.deps, id, actor)
					: await checkOut(c.var.deps, id, actor, action === "vacate")
			);
		}
	)
	.post(
		"/bookings/:id/extend",
		requirePermission({ booking: ["create-any"] }),
		async (c) => {
			const { minutes } = extendBody.parse(await c.req.json());
			return c.json(
				await extendBooking(
					c.var.deps,
					uuidParam(c, "Booking"),
					minutes,
					actorOf(c, true)
				)
			);
		}
	)
	.post(
		"/bookings/:id/reschedule",
		requirePermission({ booking: ["create-any", "cancel-any"] }),
		async (c) => {
			const input = rescheduleBody.parse(await c.req.json());
			return c.json(
				await rescheduleBooking(
					c.var.deps,
					uuidParam(c, "Booking"),
					input,
					actorOf(c, true)
				),
				201
			);
		}
	)
	.get("/guests", requirePermission({ booking: ["create-any"] }), async (c) => {
		const { q } = z
			.object({ q: z.string().trim().min(2).max(100) })
			.parse(c.req.query());
		return c.json({ items: await searchGuests(c.var.deps, q) });
	})
	.post(
		"/guests",
		requirePermission({ booking: ["create-any"] }),
		async (c) => {
			const input = guestBody.parse(await c.req.json());
			if (!(input.phone || input.email)) {
				throw new AppError(400, "VALIDATION", "A phone or email is required");
			}
			const actor = approvedUser(c);
			return c.json(
				await createGuest(c.var.deps, input, {
					id: actor.id,
					ipAddress: clientIp(c),
				}),
				201
			);
		}
	);
