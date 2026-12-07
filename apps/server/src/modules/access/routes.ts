import { Hono } from "hono";
import { z } from "zod";

import type { AppEnv } from "../../context";
import { authenticateDevice } from "../../lib/device-auth";
import { AppError } from "../../lib/errors";
import { clientIp, uuidParam } from "../../lib/request";
import { approvedUser, requirePermission } from "../../middleware/auth";
import {
	approveDevice,
	changeAccessDevice,
	createAccessDevice,
	enrollDevice,
	listAccessDevices,
	listLocations,
	listSubscriberDevices,
	revokeDevice,
	saveLocationEntity,
} from "../devices/service";
import { confirmDoor, issueQrToken, manualAccess, scanToken } from "./service";

const base64url = z
	.string()
	.regex(/^[A-Za-z0-9_-]+$/)
	.max(200);
const reason = z.string().trim().min(3).max(500);
const name = z.string().trim().min(1).max(120);

const enrollBody = z
	.object({
		label: z.string().trim().min(1).max(60),
		publicKeyJwk: z
			.object({
				crv: z.literal("P-256"),
				kty: z.literal("EC"),
				x: base64url,
				y: base64url,
			})
			.strict(),
	})
	.strict();

const qrBody = z
	.object({
		deviceId: z.uuid(),
		signature: base64url,
		timestamp: z.number().int().positive(),
	})
	.strict();

const scanBody = z
	.object({ direction: z.enum(["entry", "exit"]).optional(), token: base64url })
	.strict();

const ownerBody = z
	.object({
		accessPointId: z.uuid().optional(),
		guestId: z.uuid().optional(),
		userId: z.string().min(1).max(100).optional(),
	})
	.strict()
	.refine(
		(b) => (b.userId === undefined) !== (b.guestId === undefined),
		"Exactly one of userId or guestId"
	);

const actorOf = (c: Parameters<typeof approvedUser>[0]) => ({
	id: approvedUser(c).id,
	ipAddress: clientIp(c),
});

/** Subscriber: enroll this phone's key, list and revoke own devices, request a QR token. */
export const myDeviceRoutes = new Hono<AppEnv>()
	.get("/", async (c) =>
		c.json({
			items: await listSubscriberDevices(c.var.deps.db, {
				userId: approvedUser(c).id,
			}),
		})
	)
	.post("/", async (c) => {
		const input = enrollBody.parse(await c.req.json());
		return c.json(
			await enrollDevice(c.var.deps, approvedUser(c).id, input),
			201
		);
	})
	.post("/:id/revoke", async (c) => {
		const actor = actorOf(c);
		return c.json(
			await revokeDevice(
				c.var.deps,
				uuidParam(c, "Device"),
				"revoked by owner",
				actor,
				actor.id
			)
		);
	});

export const accessRoutes = new Hono<AppEnv>()
	.post("/qr", async (c) => {
		const user = approvedUser(c);
		const sessionId = c.var.session?.id;
		if (!sessionId) {
			throw new AppError(401, "UNAUTHENTICATED", "Sign in required");
		}
		const input = qrBody.parse(await c.req.json());
		return c.json(
			await issueQrToken(c.var.deps, input, { sessionId, userId: user.id }),
			201
		);
	})
	/** Called by a scanner, door, turnstile or simulator with its `X-Device-Key`. */
	.post("/scan", async (c) => {
		const { device, point } = await authenticateDevice(c);
		if (!point) {
			throw new AppError(
				409,
				"CONFLICT",
				"This device is not attached to an active access point"
			);
		}
		const input = scanBody.parse(await c.req.json());
		const direction =
			point.mode === "bidirectional" ? input.direction : point.mode;
		if (!direction) {
			throw new AppError(
				400,
				"VALIDATION",
				"direction is required at a bidirectional access point"
			);
		}
		return c.json(
			await scanToken(
				c.var.deps,
				{ direction, token: input.token },
				{ deviceId: device.id, pointId: point.id }
			)
		);
	})
	.post("/heartbeat", async (c) => {
		const { device } = await authenticateDevice(c);
		return c.json({ deviceId: device.id, serverTime: new Date() });
	})
	.post("/events/:id/door-confirmed", async (c) => {
		const { device } = await authenticateDevice(c);
		const id = z.coerce.number().int().positive().parse(c.req.param("id"));
		return c.json(await confirmDoor(c.var.deps, id, device.id));
	});

/** Reception: manual entry and exit (audited); exit is never refused for membership reasons. */
export const receptionAccessRoutes = new Hono<AppEnv>()
	.post(
		"/entry",
		requirePermission({ attendance: ["check-in"] }),
		async (c) => {
			const { accessPointId, ...owner } = ownerBody.parse(await c.req.json());
			return c.json(
				await manualAccess(
					c.var.deps,
					owner,
					"entry",
					{ accessPointId },
					actorOf(c)
				)
			);
		}
	)
	.post(
		"/exit",
		requirePermission({ attendance: ["check-out"] }),
		async (c) => {
			const { accessPointId, ...owner } = ownerBody.parse(await c.req.json());
			return c.json(
				await manualAccess(
					c.var.deps,
					owner,
					"exit",
					{ accessPointId },
					actorOf(c)
				)
			);
		}
	);

const deviceStatus = z.object({
	status: z.enum(["pending", "active", "revoked"]).optional(),
	userId: z.string().min(1).max(100).optional(),
});

const accessDeviceBody = z
	.object({
		accessPointId: z.uuid().nullable().default(null),
		kind: z.enum(["reception_scanner", "door", "turnstile", "simulator"]),
		name,
	})
	.strict();

const accessDeviceUpdate = z
	.object({
		accessPointId: z.uuid().nullable().optional(),
		isActive: z.boolean().optional(),
		name: name.optional(),
	})
	.strict()
	.refine((b) => Object.keys(b).length > 0, "Nothing to update");

const locationBody = z
	.object({
		code: z.string().trim().min(1).max(40),
		isActive: z.boolean().optional(),
		kind: z.enum(["site", "floor", "zone"]),
		nameAr: name,
		nameEn: name,
		parentId: z.uuid().nullable().optional(),
		sortOrder: z.number().int().min(0).max(10_000).optional(),
	})
	.strict();

const accessPointBody = z
	.object({
		code: z.string().trim().min(1).max(40),
		isActive: z.boolean().optional(),
		kind: z.enum(["reception_scanner", "door", "turnstile", "simulator"]),
		locationId: z.uuid(),
		mode: z.enum(["entry", "exit", "bidirectional"]),
		nameAr: name,
		nameEn: name,
	})
	.strict();

/** Admin: approve/revoke/replace subscriber phones; manage scanners, doors, turnstiles, points and zones. */
export const adminDeviceRoutes = new Hono<AppEnv>()
	.use(requirePermission({ device: ["manage"] }))
	.get("/subscriber-devices", async (c) =>
		c.json({
			items: await listSubscriberDevices(
				c.var.deps.db,
				deviceStatus.parse(c.req.query())
			),
		})
	)
	.post("/subscriber-devices/:id/approve", async (c) => {
		const body = z
			.object({ replacesId: z.uuid().optional() })
			.strict()
			.parse(await c.req.json().catch(() => ({})));
		return c.json(
			await approveDevice(c.var.deps, uuidParam(c, "Device"), body, actorOf(c))
		);
	})
	.post("/subscriber-devices/:id/revoke", async (c) => {
		const body = z
			.object({ reason })
			.strict()
			.parse(await c.req.json());
		return c.json(
			await revokeDevice(
				c.var.deps,
				uuidParam(c, "Device"),
				body.reason,
				actorOf(c)
			)
		);
	})
	.get("/access-devices", async (c) =>
		c.json({ items: await listAccessDevices(c.var.deps.db) })
	)
	.post("/access-devices", async (c) =>
		c.json(
			await createAccessDevice(
				c.var.deps,
				accessDeviceBody.parse(await c.req.json()),
				actorOf(c)
			),
			201
		)
	)
	.patch("/access-devices/:id", async (c) =>
		c.json(
			await changeAccessDevice(
				c.var.deps,
				uuidParam(c, "Device"),
				{
					changes: accessDeviceUpdate.parse(await c.req.json()),
					type: "update",
				},
				actorOf(c)
			)
		)
	)
	.post("/access-devices/:id/:action{rotate-key|revoke}", async (c) =>
		c.json(
			await changeAccessDevice(
				c.var.deps,
				uuidParam(c, "Device"),
				{ type: c.req.param("action") === "revoke" ? "revoke" : "rotate" },
				actorOf(c)
			)
		)
	)
	.get("/locations", async (c) => c.json(await listLocations(c.var.deps.db)))
	.post("/locations", async (c) =>
		c.json(
			await saveLocationEntity(
				c.var.deps,
				"location",
				null,
				locationBody.parse(await c.req.json()),
				actorOf(c)
			),
			201
		)
	)
	.patch("/locations/:id", async (c) =>
		c.json(
			await saveLocationEntity(
				c.var.deps,
				"location",
				uuidParam(c, "Location"),
				locationBody.partial().parse(await c.req.json()),
				actorOf(c)
			)
		)
	)
	.post("/access-points", async (c) =>
		c.json(
			await saveLocationEntity(
				c.var.deps,
				"access_point",
				null,
				accessPointBody.parse(await c.req.json()),
				actorOf(c)
			),
			201
		)
	)
	.patch("/access-points/:id", async (c) =>
		c.json(
			await saveLocationEntity(
				c.var.deps,
				"access_point",
				uuidParam(c, "Access point"),
				accessPointBody.partial().parse(await c.req.json()),
				actorOf(c)
			)
		)
	);
