import { Hono } from "hono";
import { z } from "zod";

import type { AppEnv } from "../../context";
import { clientIp, uuidParam } from "../../lib/request";
import {
	approvedUser,
	hasPermission,
	requirePermission,
} from "../../middleware/auth";
import {
	availability,
	createSpace,
	createSpaceType,
	listSpaces,
	listSpaceTypes,
	updateSpace,
	updateSpaceType,
} from "./service";

const code = z
	.string()
	.trim()
	.regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/, "Letters, digits, - and _");
const name = z.string().trim().min(1).max(120);
const minutes = z
	.number()
	.int()
	.positive()
	.max(24 * 60);
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const spaceTypeFields = {
	bookingMode: z.enum(["daily", "slot"]),
	cancellationDeadlineMinutes: z
		.number()
		.int()
		.min(0)
		.max(7 * 24 * 60),
	code,
	// Only meeting minutes are consumed by bookings (printing is recorded at the desk).
	consumesCredit: z.enum(["meeting_minutes"]).nullable(),
	isActive: z.boolean(),
	lateCancellationRestoresCredit: z.boolean(),
	maxAdvanceDays: z.number().int().min(0).max(366),
	maxMinutes: minutes.nullable(),
	minMinutes: minutes.nullable(),
	nameAr: name,
	nameEn: name,
	slotMinutes: minutes.nullable(),
	sortOrder: z.number().int().min(0).max(10_000),
};

const slotRule = (value: {
	bookingMode?: "daily" | "slot";
	slotMinutes?: number | null;
}) => value.bookingMode !== "slot" || (value.slotMinutes ?? 0) > 0;

const createTypeBody = z
	.object({
		...spaceTypeFields,
		cancellationDeadlineMinutes:
			spaceTypeFields.cancellationDeadlineMinutes.default(60),
		consumesCredit: spaceTypeFields.consumesCredit.default(null),
		isActive: spaceTypeFields.isActive.default(true),
		lateCancellationRestoresCredit:
			spaceTypeFields.lateCancellationRestoresCredit.default(false),
		maxAdvanceDays: spaceTypeFields.maxAdvanceDays.default(14),
		maxMinutes: spaceTypeFields.maxMinutes.default(null),
		minMinutes: spaceTypeFields.minMinutes.default(null),
		slotMinutes: spaceTypeFields.slotMinutes.default(null),
		sortOrder: spaceTypeFields.sortOrder.default(0),
	})
	.strict()
	.refine(slotRule, "Slot types need slotMinutes");

const updateTypeBody = z
	.object(spaceTypeFields)
	.omit({ bookingMode: true })
	.partial()
	.strict()
	.refine((value) => Object.keys(value).length > 0, "Nothing to update");

const spaceFields = {
	capacity: z.number().int().positive().max(10_000),
	code,
	isActive: z.boolean(),
	locationId: z.uuid().nullable(),
	nameAr: name,
	nameEn: name,
	notes: z.string().trim().max(1000).nullable(),
	spaceTypeId: z.uuid(),
};

const createSpaceBody = z
	.object({
		...spaceFields,
		isActive: spaceFields.isActive.default(true),
		locationId: spaceFields.locationId.default(null),
		notes: spaceFields.notes.default(null),
	})
	.strict();

const updateSpaceBody = z
	.object(spaceFields)
	.omit({ spaceTypeId: true })
	.partial()
	.strict()
	.refine((value) => Object.keys(value).length > 0, "Nothing to update");

const includeInactive = z
	.enum(["true", "false"])
	.default("false")
	.transform((value) => value === "true");

const spaceQuery = z.object({
	includeInactive,
	spaceTypeId: z.uuid().optional(),
});

const availabilityQuery = z.object({
	date: z.string().regex(DATE, "date must be YYYY-MM-DD"),
	spaceTypeId: z.uuid().optional(),
});

const actorOf = (c: Parameters<typeof approvedUser>[0]) => ({
	id: approvedUser(c).id,
	ipAddress: clientIp(c),
});

const canManage = (c: Parameters<typeof approvedUser>[0]) =>
	hasPermission(approvedUser(c).role, { space: ["manage"] });

export const spaceRoutes = new Hono<AppEnv>()
	.use(requirePermission({ space: ["read"] }))
	.get("/types", async (c) => {
		const query = z.object({ includeInactive }).parse(c.req.query());
		return c.json({
			items: await listSpaceTypes(
				c.var.deps.db,
				query.includeInactive && canManage(c)
			),
		});
	})
	.get("/availability", async (c) => {
		const query = availabilityQuery.parse(c.req.query());
		return c.json(await availability(c.var.deps, query));
	})
	.get("/", async (c) => {
		const query = spaceQuery.parse(c.req.query());
		return c.json({
			items: await listSpaces(c.var.deps.db, {
				includeInactive: query.includeInactive && canManage(c),
				spaceTypeId: query.spaceTypeId,
			}),
		});
	});

export const adminSpaceRoutes = new Hono<AppEnv>()
	.use(requirePermission({ space: ["manage"] }))
	.post("/types", async (c) =>
		c.json(
			await createSpaceType(
				c.var.deps,
				createTypeBody.parse(await c.req.json()),
				actorOf(c)
			),
			201
		)
	)
	.patch("/types/:id", async (c) =>
		c.json(
			await updateSpaceType(
				c.var.deps,
				uuidParam(c, "Space type"),
				updateTypeBody.parse(await c.req.json()),
				actorOf(c)
			)
		)
	)
	.post("/", async (c) =>
		c.json(
			await createSpace(
				c.var.deps,
				createSpaceBody.parse(await c.req.json()),
				actorOf(c)
			),
			201
		)
	)
	.patch("/:id", async (c) =>
		c.json(
			await updateSpace(
				c.var.deps,
				uuidParam(c, "Space"),
				updateSpaceBody.parse(await c.req.json()),
				actorOf(c)
			)
		)
	);
