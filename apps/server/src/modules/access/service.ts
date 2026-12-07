/**
 * Building entry and exit (visits + access events). Direction is always explicit; exit
 * is never refused for membership or money reasons; door opening is confirmed only by
 * hardware feedback, separately from the access decision.
 */
import { randomBytes, webcrypto } from "node:crypto";
import {
	accessEvents,
	devices,
	qrTokens,
	subscriberDevices,
	visits,
} from "@360workspacenadine/db/schema/access";
import { user } from "@360workspacenadine/db/schema/auth";
import { charges, subscriptions } from "@360workspacenadine/db/schema/billing";
import { bookings } from "@360workspacenadine/db/schema/bookings";
import { guests } from "@360workspacenadine/db/schema/guests";
import { accessPoints } from "@360workspacenadine/db/schema/locations";
import { and, asc, eq, gt, gte, inArray, isNull, lte, sql } from "drizzle-orm";

import type { AppDeps } from "../../context";
import {
	type Executor,
	type Transaction,
	withTransaction,
	writeAudit,
} from "../../lib/db";
import { sha256 } from "../../lib/device-auth";
import { AppError, notFound } from "../../lib/errors";
import { leaveSpaces } from "../../lib/overtime";
import { guestPolicy, setting } from "../../lib/settings";
import { businessClock, localDate, openingWindow } from "../../lib/time";

/** Exactly one of `userId` (member) or `guestId` (walk-in). */
export interface Owner {
	guestId?: string;
	userId?: string;
}
export type Direction = "entry" | "exit";

export interface AccessContext {
	actorId: string | null;
	/** Event time: server now, or an approved offline time. */
	at: Date;
	deviceId: string | null;
	method: "qr" | "manual" | "system";
	pointId: string;
	qrTokenId?: string;
	/** A reviewer applying an offline entry that already happened: membership rules are not re-run. */
	skipRules?: boolean;
	subscriberDeviceId?: string;
}

export interface AccessDecision {
	direction: Direction;
	eventId: number;
	reason?: string;
	result: "granted" | "denied";
	visitId?: string;
}

const TOKEN_BYTES = 32;
const SIGNATURE_WINDOW_MS = 60_000;

async function recordEvent(
	tx: Transaction,
	owner: Owner,
	direction: Direction,
	context: AccessContext,
	outcome: { reason?: string; visitId?: string }
): Promise<AccessDecision> {
	const [event] = await tx
		.insert(accessEvents)
		.values({
			accessPointId: context.pointId,
			actorId: context.actorId,
			denyReason: outcome.reason,
			deviceId: context.deviceId,
			direction,
			guestId: owner.guestId,
			method: context.method,
			occurredAt: context.at,
			qrTokenId: context.qrTokenId,
			result: outcome.reason ? "denied" : "granted",
			userId: owner.userId,
			visitId: outcome.visitId,
		})
		.returning({ id: accessEvents.id });
	return {
		direction,
		eventId: event?.id ?? 0,
		reason: outcome.reason,
		result: outcome.reason ? "denied" : "granted",
		visitId: outcome.visitId,
	};
}

/** Serializes one person's entries and exits (lock order: person first). */
export async function lockOwner(tx: Transaction, owner: Owner) {
	const found = owner.userId
		? await tx
				.select({ id: user.id })
				.from(user)
				.where(eq(user.id, owner.userId))
				.for("update")
		: await tx
				.select({ id: guests.id })
				.from(guests)
				.where(
					and(
						eq(guests.id, owner.guestId ?? ""),
						isNull(guests.mergedIntoId),
						isNull(guests.anonymizedAt)
					)
				)
				.for("update");
	if (found.length === 0) {
		throw notFound(owner.userId ? "User" : "Guest");
	}
}

const ownerFilter = (owner: Owner) =>
	owner.userId
		? eq(visits.userId, owner.userId)
		: eq(visits.guestId, owner.guestId ?? "");

export async function openVisit(tx: Transaction, owner: Owner) {
	const [row] = await tx
		.select()
		.from(visits)
		.where(and(ownerFilter(owner), isNull(visits.checkedOutAt)))
		.for("update");
	return row ?? null;
}

async function outstandingDirham(executor: Executor, userId: string) {
	const [row] = await executor
		.select({
			due: sql<number>`coalesce(sum((select b.due - b.paid from charge_balance("charges"."id") b)), 0)::int`,
		})
		.from(charges)
		.where(eq(charges.userId, userId));
	return row?.due ?? 0;
}

/** Why an entry must be refused now, or null when the person may enter. */
async function entryRefusal(
	tx: Transaction,
	owner: Owner,
	at: Date
): Promise<string | null> {
	if (owner.userId) {
		const [person] = await tx
			.select({
				approvalStatus: user.approvalStatus,
				banned: user.banned,
				role: user.role,
			})
			.from(user)
			.where(eq(user.id, owner.userId));
		if (!person || person.banned || person.approvalStatus !== "approved") {
			return "account_not_allowed";
		}
		if (person.role !== "subscriber") {
			return null;
		}
		const [active] = await tx
			.select({ id: subscriptions.id })
			.from(subscriptions)
			.where(
				and(
					eq(subscriptions.userId, owner.userId),
					eq(subscriptions.status, "active"),
					lte(subscriptions.startsAt, at),
					gt(subscriptions.endsAt, at)
				)
			)
			.limit(1);
		if (!active) {
			return "subscription_inactive";
		}
		if (
			(await setting(tx, "charges.blockEntryWhenUnpaid", false)) &&
			(await outstandingDirham(tx, owner.userId)) > 0
		) {
			return "unpaid_charges";
		}
		return null;
	}
	const clock = await businessClock(tx);
	const { closesAt, opensAt } = openingWindow(
		localDate(at, clock.timeZone),
		clock
	);
	const [booking] = await tx
		.select({ id: bookings.id })
		.from(bookings)
		.where(
			and(
				eq(bookings.guestId, owner.guestId ?? ""),
				inArray(bookings.status, ["confirmed", "checked_in", "completed"]),
				gt(bookings.endsAt, opensAt),
				gte(sql`${closesAt}::timestamptz`, bookings.startsAt)
			)
		)
		.limit(1);
	if (!booking) {
		return "no_booking_today";
	}
	const policy = await guestPolicy(tx);
	if (!policy.allowReentry) {
		const [earlier] = await tx
			.select({ id: visits.id })
			.from(visits)
			.where(
				and(
					eq(visits.guestId, owner.guestId ?? ""),
					gte(visits.checkedInAt, opensAt)
				)
			)
			.limit(1);
		if (earlier) {
			return "reentry_not_allowed";
		}
	}
	return null;
}

/** Opens a visit when allowed; duplicate entries are denied, never a second visit. */
export async function enter(
	tx: Transaction,
	owner: Owner,
	context: AccessContext
) {
	await lockOwner(tx, owner);
	if (await openVisit(tx, owner)) {
		return recordEvent(tx, owner, "entry", context, {
			reason: "already_inside",
		});
	}
	const refusal = context.skipRules
		? null
		: await entryRefusal(tx, owner, context.at);
	if (refusal) {
		return recordEvent(tx, owner, "entry", context, { reason: refusal });
	}
	const [point] = await tx
		.select({ locationId: accessPoints.locationId })
		.from(accessPoints)
		.where(eq(accessPoints.id, context.pointId));
	const [visit] = await tx
		.insert(visits)
		.values({
			checkedInAt: context.at,
			checkedInBy: context.actorId,
			checkInDeviceId: context.deviceId,
			checkInMethod: context.method,
			guestId: owner.guestId,
			locationId: point?.locationId,
			userId: owner.userId,
		})
		.returning({ id: visits.id });
	return recordEvent(tx, owner, "entry", context, { visitId: visit?.id });
}

/** Closes the open visit and leaves every space (stopping overtime at `at`). Never refused for money or membership. */
export async function exit(
	tx: Transaction,
	owner: Owner,
	context: AccessContext
) {
	await lockOwner(tx, owner);
	const visit = await openVisit(tx, owner);
	if (!visit) {
		return recordEvent(tx, owner, "exit", context, { reason: "no_open_visit" });
	}
	const at = context.at < visit.checkedInAt ? visit.checkedInAt : context.at;
	await tx
		.update(visits)
		.set({
			checkedOutAt: at,
			checkedOutBy: context.actorId,
			checkOutMethod: context.method,
		})
		.where(eq(visits.id, visit.id));
	await leaveSpaces(tx, owner, at, "exit", context.actorId);
	return recordEvent(
		tx,
		owner,
		"exit",
		{ ...context, at },
		{ visitId: visit.id }
	);
}

/** Reception access point used for manual operations when none is given. */
export async function defaultReceptionPoint(
	executor: Executor,
	pointId?: string
) {
	const [point] = await executor
		.select({ id: accessPoints.id })
		.from(accessPoints)
		.where(
			and(
				eq(accessPoints.isActive, true),
				pointId
					? eq(accessPoints.id, pointId)
					: eq(accessPoints.kind, "reception_scanner")
			)
		)
		.orderBy(asc(accessPoints.code))
		.limit(1);
	if (!point) {
		throw new AppError(
			409,
			"CONFLICT",
			"No active reception access point is configured"
		);
	}
	return point.id;
}

export async function manualAccess(
	{ db }: AppDeps,
	owner: Owner,
	direction: Direction,
	input: { accessPointId?: string },
	actor: { id: string; ipAddress: string | null }
) {
	const pointId = await defaultReceptionPoint(db, input.accessPointId);
	return await withTransaction(db, async (tx) => {
		const context: AccessContext = {
			actorId: actor.id,
			at: new Date(),
			deviceId: null,
			method: "manual",
			pointId,
		};
		const decision =
			direction === "entry"
				? await enter(tx, owner, context)
				: await exit(tx, owner, context);
		await writeAudit(tx, {
			action: `access.manual_${direction}`,
			actorId: actor.id,
			data: { ...owner, reason: decision.reason, result: decision.result },
			entityId: decision.visitId,
			entityType: "visit",
			ipAddress: actor.ipAddress,
		});
		return decision;
	});
}

const SIGNED_PREFIX = "360qr";

/**
 * Verifies the enrolled device's ECDSA P-256 signature over `360qr:<deviceId>:<timestamp>`.
 * The private key never leaves the phone (non-extractable WebCrypto key); a timestamp may
 * be used once (must exceed the last one) and only within ±60 s of the server clock.
 */
async function verifyDeviceSignature(
	device: typeof subscriberDevices.$inferSelect,
	timestamp: number,
	signature: string
) {
	const now = Date.now();
	if (Math.abs(now - timestamp) > SIGNATURE_WINDOW_MS) {
		return false;
	}
	if (device.lastUsedAt && timestamp <= device.lastUsedAt.getTime()) {
		return false;
	}
	try {
		const key = await webcrypto.subtle.importKey(
			"jwk",
			device.publicKeyJwk as webcrypto.JsonWebKey,
			{ name: "ECDSA", namedCurve: "P-256" },
			false,
			["verify"]
		);
		return await webcrypto.subtle.verify(
			{ hash: "SHA-256", name: "ECDSA" },
			key,
			Buffer.from(signature, "base64url"),
			new TextEncoder().encode(`${SIGNED_PREFIX}:${device.id}:${timestamp}`)
		);
	} catch {
		return false;
	}
}

/** Issues a single-use QR token (only its SHA-256 is stored) bound to device and session. */
export async function issueQrToken(
	{ db }: AppDeps,
	input: { deviceId: string; signature: string; timestamp: number },
	who: { sessionId: string; userId: string }
) {
	const ttlSeconds = await setting(db, "qr.ttlSeconds", 30);
	return await withTransaction(db, async (tx) => {
		const [device] = await tx
			.select()
			.from(subscriberDevices)
			.where(
				and(
					eq(subscriberDevices.id, input.deviceId),
					eq(subscriberDevices.userId, who.userId)
				)
			)
			.for("update");
		if (device?.status !== "active") {
			throw new AppError(403, "FORBIDDEN", "This device is not approved");
		}
		if (
			!(await verifyDeviceSignature(device, input.timestamp, input.signature))
		) {
			throw new AppError(401, "UNAUTHENTICATED", "Invalid device signature");
		}
		await tx
			.update(subscriberDevices)
			.set({ lastUsedAt: new Date(input.timestamp) })
			.where(eq(subscriberDevices.id, device.id));
		const token = randomBytes(TOKEN_BYTES).toString("base64url");
		const expiresAt = new Date(Date.now() + ttlSeconds * 1000);
		await tx.insert(qrTokens).values({
			expiresAt,
			sessionId: who.sessionId,
			subscriberDeviceId: device.id,
			tokenHash: sha256(token),
			userId: who.userId,
		});
		return { expiresAt, serverTime: new Date(), token, ttlSeconds };
	});
}

/** Why a token cannot be redeemed (for the denied event). */
async function tokenRefusal(tx: Transaction, hash: string) {
	const [row] = await tx
		.select({
			deviceStatus: subscriberDevices.status,
			expiresAt: qrTokens.expiresAt,
			id: qrTokens.id,
			redeemedAt: qrTokens.redeemedAt,
			userId: qrTokens.userId,
		})
		.from(qrTokens)
		.innerJoin(
			subscriberDevices,
			eq(subscriberDevices.id, qrTokens.subscriberDeviceId)
		)
		.where(eq(qrTokens.tokenHash, hash));
	if (!row) {
		return { reason: "invalid_token" };
	}
	if (row.redeemedAt) {
		return { reason: "token_used", userId: row.userId };
	}
	if (row.deviceStatus !== "active") {
		return { reason: "device_revoked", userId: row.userId };
	}
	return { reason: "token_expired", userId: row.userId };
}

/**
 * A scanner reads a token: redeem it atomically (one UPDATE; concurrent scans of the same
 * token cannot both succeed), then enter or exit in the same transaction.
 */
export async function scanToken(
	{ db }: AppDeps,
	input: { direction: Direction; token: string },
	scanner: { deviceId: string; pointId: string }
) {
	const hash = sha256(input.token);
	return await withTransaction(db, async (tx) => {
		const at = new Date();
		const [redeemed] = await tx
			.update(qrTokens)
			.set({ redeemedAt: at, redeemedDeviceId: scanner.deviceId })
			.where(
				and(
					eq(qrTokens.tokenHash, hash),
					isNull(qrTokens.redeemedAt),
					gt(qrTokens.expiresAt, at),
					sql`exists (select 1 from ${subscriberDevices} d where d.id = ${qrTokens.subscriberDeviceId} and d.status = 'active')`
				)
			)
			.returning();
		const context: AccessContext = {
			actorId: null,
			at,
			deviceId: scanner.deviceId,
			method: "qr",
			pointId: scanner.pointId,
			qrTokenId: redeemed?.id,
		};
		if (!redeemed) {
			const refusal = await tokenRefusal(tx, hash);
			return recordEvent(
				tx,
				{ userId: refusal.userId },
				input.direction,
				context,
				{
					reason: refusal.reason,
				}
			);
		}
		const owner = { userId: redeemed.userId };
		return input.direction === "entry"
			? await enter(tx, owner, context)
			: await exit(tx, owner, context);
	});
}

/** Verified hardware feedback that the door actually opened (never from a simulator). */
export async function confirmDoor(
	{ db }: AppDeps,
	eventId: number,
	deviceId: string
) {
	const [device] = await db
		.select({ kind: devices.kind })
		.from(devices)
		.where(eq(devices.id, deviceId));
	if (device?.kind === "simulator") {
		throw new AppError(
			409,
			"CONFLICT",
			"A simulator cannot confirm a physical door"
		);
	}
	const [row] = await db
		.update(accessEvents)
		.set({ doorConfirmedAt: new Date() })
		.where(
			and(
				eq(accessEvents.id, eventId),
				eq(accessEvents.deviceId, deviceId),
				eq(accessEvents.result, "granted"),
				isNull(accessEvents.doorConfirmedAt)
			)
		)
		.returning({
			doorConfirmedAt: accessEvents.doorConfirmedAt,
			id: accessEvents.id,
		});
	if (!row) {
		throw notFound("Pending granted event");
	}
	return row;
}
