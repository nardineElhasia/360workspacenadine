import { createHash, randomBytes } from "node:crypto";
import { devices } from "@360workspacenadine/db/schema/access";
import { accessPoints } from "@360workspacenadine/db/schema/locations";
import { and, eq, isNull } from "drizzle-orm";
import type { Context } from "hono";

import type { AppEnv } from "../context";
import { AppError } from "./errors";

const KEY_BYTES = 32;

export const sha256 = (value: string) =>
	createHash("sha256").update(value).digest("hex");

/** New random device API key; only its SHA-256 is stored. Shown once to the admin. */
export function newDeviceKey() {
	const key = randomBytes(KEY_BYTES).toString("base64url");
	return { hash: sha256(key), key };
}

export type AuthenticatedDevice = Awaited<
	ReturnType<typeof authenticateDevice>
>;

/**
 * Identifies a scanner, door, turnstile, reception terminal or simulator by its
 * `X-Device-Key`. Inactive or revoked devices are refused; last contact is recorded.
 */
export async function authenticateDevice(c: Context<AppEnv>) {
	const key = c.req.header("x-device-key");
	if (!key) {
		throw new AppError(401, "UNAUTHENTICATED", "Device key required");
	}
	const [row] = await c.var.deps.db
		.update(devices)
		.set({ lastSeenAt: new Date() })
		.where(
			and(
				eq(devices.apiKeyHash, sha256(key)),
				eq(devices.isActive, true),
				isNull(devices.revokedAt)
			)
		)
		.returning();
	if (!row) {
		throw new AppError(401, "UNAUTHENTICATED", "Unknown or disabled device");
	}
	const [point] = row.accessPointId
		? await c.var.deps.db
				.select()
				.from(accessPoints)
				.where(
					and(
						eq(accessPoints.id, row.accessPointId),
						eq(accessPoints.isActive, true)
					)
				)
		: [];
	return { device: row, point: point ?? null };
}
