import { systemSettings } from "@360workspacenadine/db/schema/system";
import { inArray } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";

import type { AppEnv } from "../../context";
import { withTransaction, writeAudit } from "../../lib/db";
import { clientIp } from "../../lib/request";
import { approvedUser, requirePermission } from "../../middleware/auth";

const MAX_DIRHAM = 100_000_000;
const int = (min: number, max: number) => z.number().int().min(min).max(max);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const hours = z
	.object({ end: z.string().regex(TIME), start: z.string().regex(TIME) })
	.strict()
	.refine((h) => h.start < h.end, "start must be before end");

/** Settings an administrator may change through the API (business data, validated). */
const EDITABLE = {
	"access.maxSubscriberDevices": int(1, 10),
	"booking.checkInEarlyMinutes": int(0, 240),
	"booking.expiryAlertMinutes": int(1, 240),
	"booking.noShowGraceMinutes": int(0, 240),
	"charges.unpaidPolicy": z
		.object({
			graceDays: int(0, 365),
			mode: z.enum([
				"allow",
				"warn",
				"block_bookings",
				"block_entry",
				"block_both",
			]),
			thresholdDirham: int(0, MAX_DIRHAM),
		})
		.strict(),
	closedDates: z.array(z.string().regex(DATE)).max(366),
	"guests.policy": z
		.object({
			allowedSpaceTypeIds: z.array(z.uuid()).max(100).nullable(),
			allowReentry: z.boolean(),
		})
		.strict(),
	"offline.maxAgeHours": int(1, 168),
	"offline.maxClockSkewMinutes": int(0, 60),
	openingHours: hours,
	"openingHours.byLocation": z.record(z.uuid(), hours),
	"overtime.enabled": z.boolean(),
	"qr.ttlSeconds": int(10, 120),
	"retention.guestAnonymization": z.enum(["off", "dry_run", "apply"]),
	"retention.guestInactiveMonths": int(1, 120),
} as const;

type EditableKey = keyof typeof EDITABLE;
const KEYS = Object.keys(EDITABLE) as EditableKey[];

const patchBody = z
	.object(
		Object.fromEntries(KEYS.map((key) => [key, EDITABLE[key].optional()]))
	)
	.strict()
	.refine((b) => Object.keys(b).length > 0, "Nothing to update");

export const adminSettingsRoutes = new Hono<AppEnv>()
	.use(requirePermission({ settings: ["manage"] }))
	.get("/", async (c) => {
		const rows = await c.var.deps.db
			.select()
			.from(systemSettings)
			.where(inArray(systemSettings.key, KEYS));
		return c.json({
			editable: KEYS,
			values: Object.fromEntries(rows.map((row) => [row.key, row.value])),
		});
	})
	.patch("/", async (c) => {
		const changes = patchBody.parse(await c.req.json());
		const actor = approvedUser(c);
		await withTransaction(c.var.deps.db, async (tx) => {
			for (const [key, value] of Object.entries(changes)) {
				// biome-ignore lint/performance/noAwaitInLoops: a few keys, one transaction.
				await tx
					.insert(systemSettings)
					.values({ key, updatedBy: actor.id, value })
					.onConflictDoUpdate({
						set: { updatedAt: new Date(), updatedBy: actor.id, value },
						target: systemSettings.key,
					});
			}
			await writeAudit(tx, {
				action: "settings.update",
				actorId: actor.id,
				data: changes,
				entityType: "system_settings",
				ipAddress: clientIp(c),
			});
		});
		return c.json({ updated: Object.keys(changes) });
	});
