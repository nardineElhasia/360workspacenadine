/**
 * Read-only views the interface needs: own visit history, reception visit and access-event
 * logs, the admin overview counters, a usage report and the audit-log viewer. Every route
 * checks a permission; nothing here writes.
 */
import { accessEvents, visits } from "@360workspacenadine/db/schema/access";
import { user } from "@360workspacenadine/db/schema/auth";
import { charges, subscriptions } from "@360workspacenadine/db/schema/billing";
import { bookings } from "@360workspacenadine/db/schema/bookings";
import { spaces, spaceTypes } from "@360workspacenadine/db/schema/catalog";
import { guests } from "@360workspacenadine/db/schema/guests";
import { locations } from "@360workspacenadine/db/schema/locations";
import { auditLogs } from "@360workspacenadine/db/schema/system";
import { and, desc, eq, gte, isNull, lt, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";

import type { AppEnv } from "../../context";
import { currentStaffPermissions } from "../../lib/financial";
import { businessClock, localDate, localToUtc } from "../../lib/time";
import {
	approvedUser,
	currentUser,
	requirePermission,
} from "../../middleware/auth";

const DAY_MS = 86_400_000;
const MAX_RANGE_DAYS = 93;
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

const isoDate = z.iso.datetime({ offset: true }).pipe(z.coerce.date());

const rangeQuery = z
	.object({
		from: isoDate,
		guestId: z.uuid().optional(),
		limit: z.coerce.number().int().min(1).max(MAX_LIMIT).default(DEFAULT_LIMIT),
		to: isoDate,
		userId: z.string().min(1).max(100).optional(),
	})
	.refine((range) => range.to > range.from, "to must be after from")
	.refine(
		(range) =>
			range.to.getTime() - range.from.getTime() <= MAX_RANGE_DAYS * DAY_MS,
		`Range is limited to ${MAX_RANGE_DAYS} days`
	);

const beforeQuery = z.object({
	before: z.coerce.number().int().positive().optional(),
	limit: z.coerce.number().int().min(1).max(MAX_LIMIT).default(DEFAULT_LIMIT),
});

const visitColumns = {
	bookingId: visits.bookingId,
	checkedInAt: visits.checkedInAt,
	checkedOutAt: visits.checkedOutAt,
	checkInMethod: visits.checkInMethod,
	checkOutMethod: visits.checkOutMethod,
	guestId: visits.guestId,
	id: visits.id,
	locationNameAr: locations.nameAr,
	locationNameEn: locations.nameEn,
	reviewFlaggedAt: visits.reviewFlaggedAt,
	userId: visits.userId,
};

const personName = sql<
	string | null
>`coalesce(${user.name}, ${guests.fullName})`.as("person_name");

/** GET /me/visits: the signed-in member's own visits, newest first. */
export const myVisitRoutes = new Hono<AppEnv>().get("/", async (c) => {
	const me = approvedUser(c);
	const { limit } = beforeQuery.parse(c.req.query());
	const items = await c.var.deps.db
		.select(visitColumns)
		.from(visits)
		.leftJoin(locations, eq(locations.id, visits.locationId))
		.where(eq(visits.userId, me.id))
		.orderBy(desc(visits.checkedInAt))
		.limit(limit);
	return c.json({ items });
});

/** GET /me/permissions: role plus the financial/attendance grants, so the UI hides what the server refuses. */
export const myPermissionRoutes = new Hono<AppEnv>().get("/", async (c) => {
	const me = currentUser(c);
	const staffPermissions =
		me.approvalStatus === "approved"
			? [...(await currentStaffPermissions(c))]
			: [];
	const { closeMinutes, openMinutes, timeZone } = await businessClock(
		c.var.deps.db
	);
	return c.json({
		approvalStatus: me.approvalStatus,
		banned: me.banned ?? false,
		closeMinutes,
		openMinutes,
		role: me.role,
		staffPermissions,
		timeZone,
	});
});

/** Reception/admin: visit history and the raw access-event log (granted and denied). */
export const receptionHistoryRoutes = new Hono<AppEnv>()
	.get("/visits", requirePermission({ attendance: ["read"] }), async (c) => {
		const query = rangeQuery.parse(c.req.query());
		const items = await c.var.deps.db
			.select({ ...visitColumns, personName })
			.from(visits)
			.leftJoin(locations, eq(locations.id, visits.locationId))
			.leftJoin(user, eq(user.id, visits.userId))
			.leftJoin(guests, eq(guests.id, visits.guestId))
			.where(
				and(
					gte(visits.checkedInAt, query.from),
					lt(visits.checkedInAt, query.to),
					query.userId ? eq(visits.userId, query.userId) : undefined,
					query.guestId ? eq(visits.guestId, query.guestId) : undefined
				)
			)
			.orderBy(desc(visits.checkedInAt))
			.limit(query.limit);
		return c.json({ items });
	})
	.get(
		"/access-events",
		requirePermission({ attendance: ["read"] }),
		async (c) => {
			const query = rangeQuery.parse(c.req.query());
			const items = await c.var.deps.db
				.select({
					denyReason: accessEvents.denyReason,
					deviceId: accessEvents.deviceId,
					direction: accessEvents.direction,
					doorConfirmedAt: accessEvents.doorConfirmedAt,
					guestId: accessEvents.guestId,
					id: accessEvents.id,
					method: accessEvents.method,
					occurredAt: accessEvents.occurredAt,
					personName,
					result: accessEvents.result,
					userId: accessEvents.userId,
				})
				.from(accessEvents)
				.leftJoin(user, eq(user.id, accessEvents.userId))
				.leftJoin(guests, eq(guests.id, accessEvents.guestId))
				.where(
					and(
						gte(accessEvents.occurredAt, query.from),
						lt(accessEvents.occurredAt, query.to),
						query.userId ? eq(accessEvents.userId, query.userId) : undefined,
						query.guestId ? eq(accessEvents.guestId, query.guestId) : undefined
					)
				)
				.orderBy(desc(accessEvents.occurredAt))
				.limit(query.limit);
			return c.json({ items });
		}
	);

const count = sql<number>`count(*)::int`;

const auditQuery = beforeQuery.extend({
	action: z.string().trim().min(1).max(100).optional(),
	actorId: z.string().min(1).max(100).optional(),
	entityType: z.string().trim().min(1).max(60).optional(),
});

const usageQuery = z
	.object({ from: isoDate, to: isoDate })
	.refine((range) => range.to > range.from, "to must be after from")
	.refine(
		(range) =>
			range.to.getTime() - range.from.getTime() <= MAX_RANGE_DAYS * DAY_MS,
		`Range is limited to ${MAX_RANGE_DAYS} days`
	);

/** Admin: dashboard counters, usage statistics and the audit log. */
export const adminInsightRoutes = new Hono<AppEnv>()
	.get(
		"/insights/overview",
		requirePermission({ report: ["read"] }),
		async (c) => {
			const { db } = c.var.deps;
			const now = new Date();
			const { timeZone } = await businessClock(db);
			const dayStart = localToUtc(localDate(now, timeZone), 0, timeZone);
			const dayEnd = new Date(dayStart.getTime() + DAY_MS);
			const [
				[pending],
				subscriptionRows,
				[inside],
				[today],
				[openCharges],
				[review],
			] = await Promise.all([
				db
					.select({ count })
					.from(user)
					.where(eq(user.approvalStatus, "pending")),
				db
					.select({ count, status: subscriptions.status })
					.from(subscriptions)
					.groupBy(subscriptions.status),
				db.select({ count }).from(visits).where(isNull(visits.checkedOutAt)),
				db
					.select({ count })
					.from(bookings)
					.where(
						and(
							lt(bookings.startsAt, dayEnd),
							gte(bookings.endsAt, dayStart),
							sql`${bookings.status} in ('confirmed', 'checked_in', 'completed')`
						)
					),
				db
					.select({
						count,
						outstandingDirham: sql<number>`coalesce(sum(d.due - d.paid), 0)::int`,
					})
					.from(
						sql`(select c.amount_dirham + coalesce((select sum(a.delta_dirham) from charge_adjustments a where a.charge_id = c.id), 0) as due,
							coalesce((select sum(case when p.kind = 'payment' then p.amount_dirham else -p.amount_dirham end) from payments p where p.charge_id = c.id), 0) as paid
							from charges c) d`
					)
					.where(sql`d.paid < d.due`),
				db
					.select({ count })
					.from(charges)
					.where(
						and(eq(charges.requiresReview, true), isNull(charges.approvedAt))
					),
			]);
			return c.json({
				bookingsToday: today?.count ?? 0,
				chargesInReview: review?.count ?? 0,
				openCharges: openCharges?.count ?? 0,
				outstandingDirham: openCharges?.outstandingDirham ?? 0,
				pendingApprovals: pending?.count ?? 0,
				peopleInside: inside?.count ?? 0,
				serverTime: now,
				subscriptionsByStatus: Object.fromEntries(
					subscriptionRows.map((row) => [row.status, row.count])
				),
			});
		}
	)
	.get(
		"/insights/usage",
		requirePermission({ report: ["read"] }),
		async (c) => {
			const { from, to } = usageQuery.parse(c.req.query());
			const { db } = c.var.deps;
			const { timeZone } = await businessClock(db);
			const [bySpaceType, visitsByDay] = await Promise.all([
				db
					.select({
						count,
						minutes: sql<number>`coalesce(sum(extract(epoch from (${bookings.endsAt} - ${bookings.startsAt})) / 60), 0)::int`,
						nameAr: spaceTypes.nameAr,
						nameEn: spaceTypes.nameEn,
						status: bookings.status,
					})
					.from(bookings)
					.innerJoin(spaceTypes, eq(spaceTypes.id, bookings.spaceTypeId))
					.where(and(gte(bookings.startsAt, from), lt(bookings.startsAt, to)))
					.groupBy(spaceTypes.nameAr, spaceTypes.nameEn, bookings.status)
					.orderBy(spaceTypes.nameEn, bookings.status),
				db
					.select({
						day: sql<string>`to_char(${visits.checkedInAt} at time zone ${timeZone}, 'YYYY-MM-DD')`,
						guests: sql<number>`count(${visits.guestId})::int`,
						members: sql<number>`count(${visits.userId})::int`,
					})
					.from(visits)
					.where(and(gte(visits.checkedInAt, from), lt(visits.checkedInAt, to)))
					.groupBy(sql`1`)
					.orderBy(sql`1`),
			]);
			const [spaceCount] = await db
				.select({ count })
				.from(spaces)
				.where(eq(spaces.isActive, true));
			return c.json({
				activeSpaces: spaceCount?.count ?? 0,
				bySpaceType,
				from,
				to,
				visitsByDay,
			});
		}
	)
	.get("/audit", requirePermission({ audit: ["read"] }), async (c) => {
		const query = auditQuery.parse(c.req.query());
		const items = await c.var.deps.db
			.select({
				action: auditLogs.action,
				actorId: auditLogs.actorId,
				actorName: user.name,
				createdAt: auditLogs.createdAt,
				data: auditLogs.data,
				entityId: auditLogs.entityId,
				entityType: auditLogs.entityType,
				id: auditLogs.id,
				ipAddress: auditLogs.ipAddress,
			})
			.from(auditLogs)
			.leftJoin(user, eq(user.id, auditLogs.actorId))
			.where(
				and(
					query.before ? lt(auditLogs.id, query.before) : undefined,
					query.action ? eq(auditLogs.action, query.action) : undefined,
					query.actorId ? eq(auditLogs.actorId, query.actorId) : undefined,
					query.entityType
						? eq(auditLogs.entityType, query.entityType)
						: undefined
				)
			)
			.orderBy(desc(auditLogs.id))
			.limit(query.limit);
		const last = items.at(-1);
		return c.json({
			items,
			nextBefore: items.length === query.limit && last ? last.id : null,
		});
	});
