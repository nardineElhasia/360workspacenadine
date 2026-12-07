/**
 * Overtime tariffs (administration), the pre-booking quote, the live counter, reception
 * occupancy and the overtime report. Live figures are computed from server time only.
 */
import { visits } from "@360workspacenadine/db/schema/access";
import { user } from "@360workspacenadine/db/schema/auth";
import { charges, subscriptions } from "@360workspacenadine/db/schema/billing";
import {
	bookings,
	type OvertimeTerms,
} from "@360workspacenadine/db/schema/bookings";
import { spaces } from "@360workspacenadine/db/schema/catalog";
import { guests } from "@360workspacenadine/db/schema/guests";
import { locations } from "@360workspacenadine/db/schema/locations";
import {
	overtimePolicies,
	overtimeSessions,
} from "@360workspacenadine/db/schema/overtime";
import {
	and,
	asc,
	desc,
	eq,
	gt,
	gte,
	inArray,
	isNull,
	lt,
	lte,
	sql,
} from "drizzle-orm";

import type { AppDeps } from "../../context";
import { type Executor, withTransaction, writeAudit } from "../../lib/db";
import { notFound } from "../../lib/errors";
import { computeOvertime, resolveOvertimeTerms } from "../../lib/overtime";
import { businessClock } from "../../lib/time";

interface Actor {
	id: string;
	ipAddress: string | null;
}

export type PolicyInput = Partial<
	Omit<
		typeof overtimePolicies.$inferInsert,
		"createdAt" | "createdBy" | "id" | "updatedAt"
	>
>;

export async function listPolicies(executor: Executor) {
	return await executor
		.select()
		.from(overtimePolicies)
		.orderBy(desc(overtimePolicies.priority), asc(overtimePolicies.name));
}

/** Creates or updates a tariff. Bookings keep the terms frozen when they were made. */
export async function savePolicy(
	{ db }: AppDeps,
	id: string | null,
	input: PolicyInput,
	actor: Actor
) {
	return await withTransaction(db, async (tx) => {
		const [row] = id
			? await tx
					.update(overtimePolicies)
					.set(input)
					.where(eq(overtimePolicies.id, id))
					.returning()
			: await tx
					.insert(overtimePolicies)
					.values({
						...(input as typeof overtimePolicies.$inferInsert),
						createdBy: actor.id,
					})
					.returning();
		if (!row) {
			throw notFound("Overtime policy");
		}
		await writeAudit(tx, {
			action: id ? "overtime_policy.update" : "overtime_policy.create",
			actorId: actor.id,
			data: input,
			entityId: row.id,
			entityType: "overtime_policy",
			ipAddress: actor.ipAddress,
		});
		return row;
	});
}

/** The tariff that a booking made now would freeze (shown before confirming). */
export async function quoteTerms(
	executor: Executor,
	spaceId: string,
	userId: string | null
) {
	const [space] = await executor
		.select({ spaceTypeId: spaces.spaceTypeId })
		.from(spaces)
		.where(eq(spaces.id, spaceId));
	if (!space) {
		throw notFound("Space");
	}
	const now = new Date();
	const [subscription] = userId
		? await executor
				.select({ planId: subscriptions.planId })
				.from(subscriptions)
				.where(
					and(
						eq(subscriptions.userId, userId),
						eq(subscriptions.status, "active"),
						lte(subscriptions.startsAt, now),
						gt(subscriptions.endsAt, now)
					)
				)
				.limit(1)
		: [];
	const terms = await resolveOvertimeTerms(executor, {
		planId: subscription?.planId ?? null,
		spaceTypeId: space.spaceTypeId,
	});
	return { explanation: explainTerms(terms), serverTime: now, terms };
}

/**
 * How the charge is computed, as data the UI renders in Arabic or English before booking:
 * a started unit counts; amounts are dirhams (1 LYD = 1000, three decimals); server time.
 */
export function explainTerms(terms: OvertimeTerms | null) {
	if (!terms) {
		return { billed: false as const };
	}
	return {
		billed: true as const,
		capDirham: terms.autoChargeCapDirham,
		capMinutes: terms.autoChargeCapMinutes ?? null,
		clock: "server" as const,
		freeMinutesAfterEnd: terms.graceMinutes,
		pricePerUnitDirham: Math.round(
			(terms.unitMinutes * terms.rateDirhamPerHour) / 60
		),
		rateDirhamPerHour: terms.rateDirhamPerHour,
		rounding: terms.rounding,
		startedUnitCounts: true,
		unitMinutes: terms.unitMinutes,
	};
}

type SessionRow = typeof overtimeSessions.$inferSelect;

function liveFigures(session: SessionRow, now: Date) {
	if (session.status !== "running") {
		return {
			billableMinutes: session.billableMinutes,
			elapsedMinutes: Math.floor(
				((session.endedAt ?? now).getTime() -
					session.scheduledEndAt.getTime()) /
					60_000
			),
			estimatedAmountDirham: session.amountDirham,
		};
	}
	return computeOvertime(
		session.terms,
		session.scheduledEndAt,
		session.billingStartsAt,
		now
	);
}

const sessionView = (session: SessionRow, now: Date) => ({
	...liveFigures(session, now),
	autoChargeCapDirham: session.terms.autoChargeCapDirham,
	autoChargeCapMinutes: session.terms.autoChargeCapMinutes ?? null,
	billingStartsAt: session.billingStartsAt,
	endedAt: session.endedAt,
	endReason: session.endReason,
	id: session.id,
	rateDirhamPerHour: session.terms.rateDirhamPerHour,
	scheduledEndAt: session.scheduledEndAt,
	startedAt: session.startedAt,
	status: session.status,
	unauthorizedSince: session.unauthorizedSince,
	unitMinutes: session.terms.unitMinutes,
});

/**
 * Live counter for the signed-in person: building visit, today's bookings with seconds
 * left, and overtime figures (minutes, billable minutes, estimate) at server time.
 */
export async function myAttendance(executor: Executor, userId: string) {
	const now = new Date();
	const dayAgo = new Date(now.getTime() - 86_400_000);
	const [visit] = await executor
		.select()
		.from(visits)
		.where(and(eq(visits.userId, userId), isNull(visits.checkedOutAt)));
	const rows = await executor
		.select({ booking: bookings, session: overtimeSessions, space: spaces })
		.from(bookings)
		.innerJoin(spaces, eq(spaces.id, bookings.spaceId))
		.leftJoin(overtimeSessions, eq(overtimeSessions.bookingId, bookings.id))
		.where(
			and(
				eq(bookings.userId, userId),
				inArray(bookings.status, ["confirmed", "checked_in"]),
				gte(bookings.endsAt, dayAgo),
				lt(bookings.startsAt, new Date(now.getTime() + 86_400_000))
			)
		)
		.orderBy(asc(bookings.startsAt));
	return {
		bookings: rows.map(({ booking, session, space }) => ({
			checkedInAt: booking.checkedInAt,
			endsAt: booking.endsAt,
			id: booking.id,
			originalEndsAt: booking.originalEndsAt ?? booking.endsAt,
			overtime: session ? sessionView(session, now) : null,
			overtimeTerms: booking.overtimeTerms,
			secondsLeft: Math.max(
				0,
				Math.floor((booking.endsAt.getTime() - now.getTime()) / 1000)
			),
			spaceCode: space.code,
			spaceId: space.id,
			startsAt: booking.startsAt,
			status: booking.status,
		})),
		serverTime: now,
		timeZone: (await businessClock(executor)).timeZone,
		visit: visit
			? {
					checkedInAt: visit.checkedInAt,
					id: visit.id,
					locationId: visit.locationId,
				}
			: null,
	};
}

/**
 * Reception board: people inside, occupancy per space and rolled up per zone, floor and
 * site, and running overtime (amounts only with `payment.read`).
 */
export async function occupancy(executor: Executor, showAmounts: boolean) {
	const now = new Date();
	const inside = await executor
		.select({
			checkedInAt: visits.checkedInAt,
			guestId: visits.guestId,
			guestName: guests.fullName,
			locationId: visits.locationId,
			userId: visits.userId,
			userName: user.name,
			visitId: visits.id,
		})
		.from(visits)
		.leftJoin(user, eq(user.id, visits.userId))
		.leftJoin(guests, eq(guests.id, visits.guestId))
		.where(isNull(visits.checkedOutAt))
		.orderBy(asc(visits.checkedInAt));
	const spaceRows = await executor
		.select({
			capacity: spaces.capacity,
			code: spaces.code,
			id: spaces.id,
			inUse: sql<number>`(select count(*) from bookings b where b.space_id = ${spaces.id} and b.status = 'checked_in')::int`,
			locationId: spaces.locationId,
		})
		.from(spaces)
		.where(eq(spaces.isActive, true))
		.orderBy(asc(spaces.code));
	const locationRows = await executor
		.select({
			code: locations.code,
			id: locations.id,
			kind: locations.kind,
			parentId: locations.parentId,
		})
		.from(locations);
	const parents = new Map(locationRows.map((l) => [l.id, l.parentId]));
	const totals = new Map(
		locationRows.map((l) => [l.id, { capacity: 0, inUse: 0, people: 0 }])
	);
	const climb = (
		start: string | null,
		add: (t: { capacity: number; inUse: number; people: number }) => void
	) => {
		let id = start;
		while (id) {
			const total = totals.get(id);
			if (total) {
				add(total);
			}
			id = parents.get(id) ?? null;
		}
	};
	for (const space of spaceRows) {
		climb(space.locationId, (t) => {
			t.capacity += space.capacity;
			t.inUse += space.inUse;
		});
	}
	for (const person of inside) {
		climb(person.locationId, (t) => {
			t.people += 1;
		});
	}
	const running = await executor
		.select({ booking: bookings, session: overtimeSessions })
		.from(overtimeSessions)
		.innerJoin(bookings, eq(bookings.id, overtimeSessions.bookingId))
		.where(eq(overtimeSessions.status, "running"))
		.orderBy(asc(overtimeSessions.startedAt));
	return {
		inside,
		locations: locationRows.map((l) => ({ ...l, ...totals.get(l.id) })),
		overtime: running.map(({ booking, session }) => {
			const view = sessionView(session, now);
			return {
				...view,
				bookingId: booking.id,
				estimatedAmountDirham: showAmounts ? view.estimatedAmountDirham : null,
				guestId: booking.guestId,
				rateDirhamPerHour: showAmounts ? view.rateDirhamPerHour : null,
				spaceId: booking.spaceId,
				userId: booking.userId,
			};
		}),
		serverTime: now,
		spaces: spaceRows,
	};
}

/** Overtime between two instants: sessions, minutes, billed, paid, under review. */
export async function overtimeReport(
	executor: Executor,
	range: { from: Date; to: Date }
) {
	const [summary] = await executor
		.select({
			billableMinutes: sql<number>`coalesce(sum(${overtimeSessions.billableMinutes}), 0)::int`,
			billedDirham: sql<number>`coalesce(sum(${overtimeSessions.amountDirham}), 0)::int`,
			inReview: sql<number>`count(*) filter (where ${overtimeSessions.status} = 'review')::int`,
			sessions: sql<number>`count(*)::int`,
			unauthorized: sql<number>`count(${overtimeSessions.unauthorizedSince})::int`,
		})
		.from(overtimeSessions)
		.where(
			and(
				gte(overtimeSessions.startedAt, range.from),
				lt(overtimeSessions.startedAt, range.to)
			)
		);
	const [money] = await executor
		.select({
			dueDirham: sql<number>`coalesce(sum((select due from charge_balance(${charges.id}))), 0)::int`,
			paidDirham: sql<number>`coalesce(sum((select paid from charge_balance(${charges.id}))), 0)::int`,
		})
		.from(charges)
		.where(
			and(
				eq(charges.kind, "overtime"),
				gte(charges.createdAt, range.from),
				lt(charges.createdAt, range.to)
			)
		);
	return { ...summary, ...money, from: range.from, to: range.to };
}
