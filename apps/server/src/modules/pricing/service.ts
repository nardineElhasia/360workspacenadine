/**
 * Guest tariffs (day pass and room fee). Prices are data set by the administrator; a price
 * change adds a new row and retires the old one, so issued charges keep their tariff.
 */
import { guestRates } from "@360workspacenadine/db/schema/billing";
import { spaces, spaceTypes } from "@360workspacenadine/db/schema/catalog";
import { and, desc, eq, isNull, or, sql } from "drizzle-orm";

import type { AppDeps } from "../../context";
import { type Executor, withTransaction, writeAudit } from "../../lib/db";
import { AppError, notFound } from "../../lib/errors";
import {
	businessClock,
	localDate,
	MINUTE_MS,
	openingWindow,
} from "../../lib/time";

interface Actor {
	id: string;
	ipAddress: string | null;
}

export type GuestRateKind = "day_pass" | "room_fee";

export interface GuestRateInput {
	kind: GuestRateKind;
	priceDirham: number;
	spaceId?: string;
	spaceTypeId?: string;
	unitMinutes?: number;
}

const scopeFilter = (input: { spaceId?: string; spaceTypeId?: string }) =>
	and(
		input.spaceId
			? eq(guestRates.spaceId, input.spaceId)
			: isNull(guestRates.spaceId),
		input.spaceTypeId
			? eq(guestRates.spaceTypeId, input.spaceTypeId)
			: isNull(guestRates.spaceTypeId)
	);

export async function listGuestRates(
	executor: Executor,
	includeRetired: boolean
) {
	return await executor
		.select()
		.from(guestRates)
		.where(includeRetired ? undefined : isNull(guestRates.retiredAt))
		.orderBy(desc(guestRates.createdAt))
		.limit(500);
}

/** Publishes a tariff for a scope (global, space type or space), retiring the previous one atomically. */
export async function publishGuestRate(
	{ db }: AppDeps,
	input: GuestRateInput,
	actor: Actor
) {
	return await withTransaction(db, async (tx) => {
		const now = new Date();
		const [retired] = await tx
			.update(guestRates)
			.set({ retiredAt: now })
			.where(
				and(
					eq(guestRates.kind, input.kind),
					isNull(guestRates.retiredAt),
					scopeFilter(input)
				)
			)
			.returning({ id: guestRates.id });
		const [row] = await tx
			.insert(guestRates)
			.values({
				createdBy: actor.id,
				kind: input.kind,
				priceDirham: input.priceDirham,
				spaceId: input.spaceId,
				spaceTypeId: input.spaceTypeId,
				unitMinutes: input.kind === "room_fee" ? input.unitMinutes : null,
			})
			.returning();
		await writeAudit(tx, {
			action: "guest_rate.publish",
			actorId: actor.id,
			data: { ...input, replaces: retired?.id },
			entityId: row?.id,
			entityType: "guest_rate",
			ipAddress: actor.ipAddress,
		});
		return row;
	});
}

export async function retireGuestRate(
	{ db }: AppDeps,
	id: string,
	actor: Actor
) {
	return await withTransaction(db, async (tx) => {
		const [row] = await tx
			.update(guestRates)
			.set({ retiredAt: new Date() })
			.where(and(eq(guestRates.id, id), isNull(guestRates.retiredAt)))
			.returning();
		if (!row) {
			throw notFound("Active guest tariff");
		}
		await writeAudit(tx, {
			action: "guest_rate.retire",
			actorId: actor.id,
			entityId: id,
			entityType: "guest_rate",
			ipAddress: actor.ipAddress,
		});
		return row;
	});
}

/** Active tariff for a space: the space's own, else its type's, else the global one. */
export async function activeGuestRate(
	executor: Executor,
	kind: GuestRateKind,
	space: { id: string; spaceTypeId: string }
) {
	const [rate] = await executor
		.select()
		.from(guestRates)
		.where(
			and(
				eq(guestRates.kind, kind),
				isNull(guestRates.retiredAt),
				or(
					eq(guestRates.spaceId, space.id),
					eq(guestRates.spaceTypeId, space.spaceTypeId),
					and(isNull(guestRates.spaceId), isNull(guestRates.spaceTypeId))
				)
			)
		)
		.orderBy(
			sql`(${guestRates.spaceId} is not null)::int desc`,
			sql`(${guestRates.spaceTypeId} is not null)::int desc`
		)
		.limit(1);
	return rate ?? null;
}

/**
 * Price of a guest booking: a day pass for daily spaces, otherwise the room fee per
 * started unit of the booked duration. Refused when the administrator set no tariff.
 */
export async function guestPrice(
	executor: Executor,
	space: { id: string; spaceTypeId: string },
	mode: "daily" | "slot",
	period: { endsAt: Date; startsAt: Date }
) {
	const kind: GuestRateKind = mode === "daily" ? "day_pass" : "room_fee";
	const rate = await activeGuestRate(executor, kind, space);
	if (!rate) {
		throw new AppError(
			409,
			"CONFLICT",
			"No approved guest tariff for this space; the administrator must set one"
		);
	}
	const minutes =
		(period.endsAt.getTime() - period.startsAt.getTime()) / MINUTE_MS;
	const units = rate.unitMinutes ? Math.ceil(minutes / rate.unitMinutes) : 1;
	return {
		kind,
		minutes,
		priceDirham: units * rate.priceDirham,
		rate,
		units,
	};
}

/** Cost and availability shown to reception before confirming a guest booking. */
export async function guestQuote(
	executor: Executor,
	input: { date?: string; endsAt?: Date; spaceId: string; startsAt?: Date }
) {
	const [row] = await executor
		.select({ space: spaces, type: spaceTypes })
		.from(spaces)
		.innerJoin(spaceTypes, eq(spaceTypes.id, spaces.spaceTypeId))
		.where(eq(spaces.id, input.spaceId));
	if (!row) {
		throw notFound("Space");
	}
	let period: { endsAt: Date; startsAt: Date };
	if (row.type.bookingMode === "daily") {
		const clock = await businessClock(executor);
		const { closesAt, opensAt } = openingWindow(
			input.date ?? localDate(new Date(), clock.timeZone),
			clock
		);
		period = { endsAt: closesAt, startsAt: opensAt };
	} else if (input.startsAt && input.endsAt && input.endsAt > input.startsAt) {
		period = { endsAt: input.endsAt, startsAt: input.startsAt };
	} else {
		throw new AppError(
			400,
			"VALIDATION",
			"Slot spaces need startsAt and endsAt"
		);
	}
	const price = await guestPrice(
		executor,
		row.space,
		row.type.bookingMode,
		period
	);
	const [peak] = await executor
		.execute<{ n: number }>(
			sql`select space_peak_occupancy(${row.space.id}, ${period.startsAt.toISOString()}::timestamptz, ${period.endsAt.toISOString()}::timestamptz) as n`
		)
		.then((r) => r.rows);
	return {
		...period,
		available: Number(peak?.n ?? 0) < row.space.capacity && row.space.isActive,
		minutes: price.minutes,
		priceDirham: price.priceDirham,
		rateId: price.rate.id,
		unitMinutes: price.rate.unitMinutes,
		unitPriceDirham: price.rate.priceDirham,
		units: price.units,
	};
}
