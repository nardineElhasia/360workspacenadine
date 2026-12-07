import { createHash, webcrypto } from "node:crypto";
import {
	devices,
	subscriberDevices,
} from "@360workspacenadine/db/schema/access";
import { user } from "@360workspacenadine/db/schema/auth";
import {
	accessPoints,
	locations,
} from "@360workspacenadine/db/schema/locations";
import { and, asc, desc, eq, isNull } from "drizzle-orm";

import type { AppDeps } from "../../context";
import {
	type Executor,
	notify,
	withTransaction,
	writeAudit,
} from "../../lib/db";
import { newDeviceKey } from "../../lib/device-auth";
import { AppError, notFound } from "../../lib/errors";

interface Actor {
	id: string;
	ipAddress: string | null;
}

export interface PublicKeyJwk {
	crv: "P-256";
	kty: "EC";
	x: string;
	y: string;
}

/** RFC 7638 thumbprint: identifies the key, not the browser (no fingerprinting). */
const thumbprint = (jwk: PublicKeyJwk) =>
	createHash("sha256")
		.update(JSON.stringify({ crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y }))
		.digest("base64url");

const deviceColumns = {
	approvedAt: subscriberDevices.approvedAt,
	createdAt: subscriberDevices.createdAt,
	id: subscriberDevices.id,
	keyThumbprint: subscriberDevices.keyThumbprint,
	label: subscriberDevices.label,
	lastUsedAt: subscriberDevices.lastUsedAt,
	replacesId: subscriberDevices.replacesId,
	revokedAt: subscriberDevices.revokedAt,
	revokeReason: subscriberDevices.revokeReason,
	status: subscriberDevices.status,
	userId: subscriberDevices.userId,
};

async function isP256Key(jwk: PublicKeyJwk) {
	try {
		await webcrypto.subtle.importKey(
			"jwk",
			jwk,
			{ name: "ECDSA", namedCurve: "P-256" },
			false,
			["verify"]
		);
		return true;
	} catch {
		return false;
	}
}

/** A phone registers its public key (pending until an admin approves it). */
export async function enrollDevice(
	{ db }: AppDeps,
	userId: string,
	input: { label: string; publicKeyJwk: PublicKeyJwk }
) {
	const jwk = {
		crv: input.publicKeyJwk.crv,
		kty: input.publicKeyJwk.kty,
		x: input.publicKeyJwk.x,
		y: input.publicKeyJwk.y,
	};
	if (!(await isP256Key(jwk))) {
		throw new AppError(400, "VALIDATION", "Invalid P-256 public key");
	}
	const [row] = await db
		.insert(subscriberDevices)
		.values({
			keyThumbprint: thumbprint(jwk),
			label: input.label,
			publicKeyJwk: jwk,
			userId,
		})
		.returning(deviceColumns);
	return row;
}

export async function listSubscriberDevices(
	executor: Executor,
	filter: { status?: "pending" | "active" | "revoked"; userId?: string }
) {
	return await executor
		.select({ ...deviceColumns, userName: user.name })
		.from(subscriberDevices)
		.leftJoin(user, eq(user.id, subscriberDevices.userId))
		.where(
			and(
				filter.userId ? eq(subscriberDevices.userId, filter.userId) : undefined,
				filter.status ? eq(subscriberDevices.status, filter.status) : undefined
			)
		)
		.orderBy(desc(subscriberDevices.createdAt))
		.limit(200);
}

async function revokeInTransaction(
	tx: Parameters<Parameters<typeof withTransaction>[1]>[0],
	id: string,
	reason: string,
	actor: Actor,
	ownerId?: string
) {
	const [row] = await tx
		.update(subscriberDevices)
		.set({
			revokedAt: new Date(),
			revokedBy: actor.id,
			revokeReason: reason,
			status: "revoked",
		})
		.where(
			and(
				eq(subscriberDevices.id, id),
				ownerId ? eq(subscriberDevices.userId, ownerId) : undefined
			)
		)
		.returning(deviceColumns);
	if (!row) {
		throw notFound("Device");
	}
	await writeAudit(tx, {
		action: "subscriber_device.revoke",
		actorId: actor.id,
		data: { reason },
		entityId: id,
		entityType: "subscriber_device",
		ipAddress: actor.ipAddress,
	});
	await notify(tx, row.userId, "device_revoked", {
		deviceId: id,
		label: row.label,
	});
	return row;
}

/** Revocation is final and immediate: the database refuses QR tokens of a non-active device. */
export async function revokeDevice(
	{ db }: AppDeps,
	id: string,
	reason: string,
	actor: Actor,
	ownerId?: string
) {
	return await withTransaction(db, (tx) =>
		revokeInTransaction(tx, id, reason, actor, ownerId)
	);
}

/** Approves a pending device; with `replacesId`, revokes the old phone first (phone replacement). */
export async function approveDevice(
	{ db }: AppDeps,
	id: string,
	input: { replacesId?: string },
	actor: Actor
) {
	return await withTransaction(db, async (tx) => {
		const [device] = await tx
			.select()
			.from(subscriberDevices)
			.where(eq(subscriberDevices.id, id))
			.for("update");
		if (!device) {
			throw notFound("Device");
		}
		if (device.status !== "pending") {
			throw new AppError(
				409,
				"CONFLICT",
				`A ${device.status} device cannot be approved`
			);
		}
		if (input.replacesId) {
			const [old] = await tx
				.select({ userId: subscriberDevices.userId })
				.from(subscriberDevices)
				.where(eq(subscriberDevices.id, input.replacesId));
			if (old?.userId !== device.userId) {
				throw notFound("Replaced device");
			}
			await revokeInTransaction(tx, input.replacesId, "replaced", actor);
		}
		const [row] = await tx
			.update(subscriberDevices)
			.set({
				approvedAt: new Date(),
				approvedBy: actor.id,
				replacesId: input.replacesId,
				status: "active",
			})
			.where(eq(subscriberDevices.id, id))
			.returning(deviceColumns);
		await writeAudit(tx, {
			action: "subscriber_device.approve",
			actorId: actor.id,
			data: { replacesId: input.replacesId },
			entityId: id,
			entityType: "subscriber_device",
			ipAddress: actor.ipAddress,
		});
		await notify(tx, device.userId, "device_approved", {
			deviceId: id,
			label: device.label,
		});
		return row;
	});
}

const ONLINE_MS = 120_000;

const accessDeviceColumns = {
	accessPointId: devices.accessPointId,
	createdAt: devices.createdAt,
	id: devices.id,
	isActive: devices.isActive,
	kind: devices.kind,
	lastSeenAt: devices.lastSeenAt,
	name: devices.name,
	revokedAt: devices.revokedAt,
};

export async function listAccessDevices(executor: Executor) {
	const rows = await executor
		.select(accessDeviceColumns)
		.from(devices)
		.orderBy(asc(devices.name));
	const now = Date.now();
	return rows.map((row) => ({
		...row,
		online:
			row.lastSeenAt !== null && now - row.lastSeenAt.getTime() <= ONLINE_MS,
	}));
}

/** Registers a scanner, door, turnstile, reception terminal or simulator; the key is returned once. */
export async function createAccessDevice(
	{ db }: AppDeps,
	input: {
		accessPointId: string | null;
		kind: "reception_scanner" | "door" | "turnstile" | "simulator";
		name: string;
	},
	actor: Actor
) {
	const { hash, key } = newDeviceKey();
	return await withTransaction(db, async (tx) => {
		const [row] = await tx
			.insert(devices)
			.values({ ...input, apiKeyHash: hash, createdBy: actor.id })
			.returning(accessDeviceColumns);
		await writeAudit(tx, {
			action: "access_device.create",
			actorId: actor.id,
			data: { kind: input.kind },
			entityId: row?.id,
			entityType: "device",
			ipAddress: actor.ipAddress,
		});
		return { apiKey: key, device: row };
	});
}

export async function changeAccessDevice(
	{ db }: AppDeps,
	id: string,
	action:
		| { type: "rotate" }
		| { type: "revoke" }
		| {
				changes: {
					accessPointId?: string | null;
					isActive?: boolean;
					name?: string;
				};
				type: "update";
		  },
	actor: Actor
) {
	return await withTransaction(db, async (tx) => {
		const { hash, key } = newDeviceKey();
		let values: Partial<typeof devices.$inferInsert>;
		if (action.type === "rotate") {
			values = { apiKeyHash: hash };
		} else if (action.type === "revoke") {
			values = { isActive: false, revokedAt: new Date() };
		} else {
			values = action.changes;
		}
		const [row] = await tx
			.update(devices)
			.set(values)
			.where(and(eq(devices.id, id), isNull(devices.revokedAt)))
			.returning(accessDeviceColumns);
		if (!row) {
			throw notFound("Active device");
		}
		await writeAudit(tx, {
			action: `access_device.${action.type}`,
			actorId: actor.id,
			data: action.type === "update" ? action.changes : undefined,
			entityId: id,
			entityType: "device",
			ipAddress: actor.ipAddress,
		});
		return action.type === "rotate"
			? { apiKey: key, device: row }
			: { device: row };
	});
}

export async function listLocations(executor: Executor) {
	const [locationRows, pointRows] = [
		await executor
			.select()
			.from(locations)
			.orderBy(asc(locations.sortOrder), asc(locations.code)),
		await executor.select().from(accessPoints).orderBy(asc(accessPoints.code)),
	];
	return { accessPoints: pointRows, locations: locationRows };
}

export async function saveLocationEntity(
	{ db }: AppDeps,
	entity: "location" | "access_point",
	id: string | null,
	values: Record<string, unknown>,
	actor: Actor
) {
	const table = entity === "location" ? locations : accessPoints;
	return await withTransaction(db, async (tx) => {
		const [row] = id
			? await tx.update(table).set(values).where(eq(table.id, id)).returning()
			: await tx
					.insert(table)
					.values(values as never)
					.returning();
		if (!row) {
			throw notFound(entity === "location" ? "Location" : "Access point");
		}
		await writeAudit(tx, {
			action: `${entity}.${id ? "update" : "create"}`,
			actorId: actor.id,
			data: values,
			entityId: row.id,
			entityType: entity,
			ipAddress: actor.ipAddress,
		});
		return row;
	});
}
