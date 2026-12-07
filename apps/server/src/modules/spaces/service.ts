import { spaces, spaceTypes } from "@360workspacenadine/db/schema/catalog";
import { and, asc, eq, sql } from "drizzle-orm";

import type { AppDeps } from "../../context";
import { type Executor, withTransaction, writeAudit } from "../../lib/db";
import { notFound } from "../../lib/errors";
import { businessClock, openingWindow } from "../../lib/time";

interface Actor {
	id: string;
	ipAddress: string | null;
}
export type SpaceTypeInput = Omit<
	typeof spaceTypes.$inferInsert,
	"createdAt" | "id" | "updatedAt"
>;
export type SpaceInput = Omit<
	typeof spaces.$inferInsert,
	"createdAt" | "id" | "updatedAt"
>;

export async function listSpaceTypes(
	executor: Executor,
	includeInactive: boolean
) {
	return await executor
		.select()
		.from(spaceTypes)
		.where(includeInactive ? undefined : eq(spaceTypes.isActive, true))
		.orderBy(asc(spaceTypes.sortOrder), asc(spaceTypes.code));
}

export async function listSpaces(
	executor: Executor,
	filter: { includeInactive: boolean; spaceTypeId?: string }
) {
	return await executor
		.select({
			capacity: spaces.capacity,
			code: spaces.code,
			id: spaces.id,
			isActive: spaces.isActive,
			locationId: spaces.locationId,
			nameAr: spaces.nameAr,
			nameEn: spaces.nameEn,
			notes: spaces.notes,
			spaceTypeId: spaces.spaceTypeId,
		})
		.from(spaces)
		.innerJoin(spaceTypes, eq(spaceTypes.id, spaces.spaceTypeId))
		.where(
			and(
				filter.includeInactive
					? undefined
					: and(eq(spaces.isActive, true), eq(spaceTypes.isActive, true)),
				filter.spaceTypeId
					? eq(spaces.spaceTypeId, filter.spaceTypeId)
					: undefined
			)
		)
		.orderBy(asc(spaceTypes.sortOrder), asc(spaces.code));
}

async function audited<T>(
	{ db }: AppDeps,
	actor: Actor,
	entityType: string,
	action: string,
	work: (
		tx: Parameters<Parameters<typeof withTransaction>[1]>[0]
	) => Promise<T & { id: string }>,
	data?: Record<string, unknown>
) {
	return await withTransaction(db, async (tx) => {
		const row = await work(tx);
		await writeAudit(tx, {
			action,
			actorId: actor.id,
			data,
			entityId: row.id,
			entityType,
			ipAddress: actor.ipAddress,
		});
		return row;
	});
}

export const createSpaceType = (
	deps: AppDeps,
	input: SpaceTypeInput,
	actor: Actor
) =>
	audited(
		deps,
		actor,
		"space_type",
		"space_type.create",
		async (tx) => {
			const [row] = await tx.insert(spaceTypes).values(input).returning();
			if (!row) {
				throw new Error("Space type insert returned no row");
			}
			return row;
		},
		{ code: input.code }
	);

export const updateSpaceType = (
	deps: AppDeps,
	id: string,
	changes: Partial<SpaceTypeInput>,
	actor: Actor
) =>
	audited(
		deps,
		actor,
		"space_type",
		"space_type.update",
		async (tx) => {
			const [row] = await tx
				.update(spaceTypes)
				.set(changes)
				.where(eq(spaceTypes.id, id))
				.returning();
			if (!row) {
				throw notFound("Space type");
			}
			return row;
		},
		changes
	);

export const createSpace = (deps: AppDeps, input: SpaceInput, actor: Actor) =>
	audited(
		deps,
		actor,
		"space",
		"space.create",
		async (tx) => {
			const [row] = await tx.insert(spaces).values(input).returning();
			if (!row) {
				throw new Error("Space insert returned no row");
			}
			return row;
		},
		{ code: input.code }
	);

/** Capacity reductions and deactivation under future bookings are refused by DB triggers (409). */
export const updateSpace = (
	deps: AppDeps,
	id: string,
	changes: Partial<SpaceInput>,
	actor: Actor
) =>
	audited(
		deps,
		actor,
		"space",
		"space.update",
		async (tx) => {
			const [row] = await tx
				.update(spaces)
				.set(changes)
				.where(eq(spaces.id, id))
				.returning();
			if (!row) {
				throw notFound("Space");
			}
			return row;
		},
		changes
	);

interface AvailabilityRow {
	ends_at: Date;
	free: number;
	space_id: string;
	starts_at: Date;
}

/**
 * Free places per bookable unit of a local business day: each slot for slot types,
 * the whole opening window for daily types. Uses the same peak-occupancy function as
 * the booking trigger, so what is shown free is what can be booked.
 */
export async function availability(
	{ db }: AppDeps,
	filter: { date: string; spaceTypeId?: string }
) {
	const clock = await businessClock(db);
	const { closesAt, opensAt } = openingWindow(filter.date, clock);
	const list = await listSpaces(db, {
		includeInactive: false,
		spaceTypeId: filter.spaceTypeId,
	});
	const result = await db.execute(sql`
		select s.id as space_id, g.slot_start as starts_at,
		       least(g.slot_start + g.step, ${closesAt}::timestamptz) as ends_at,
		       s.capacity - space_peak_occupancy(s.id, g.slot_start,
		         least(g.slot_start + g.step, ${closesAt}::timestamptz), null) as free
		from spaces s
		join space_types t on t.id = s.space_type_id
		cross join lateral (
			select gs as slot_start,
			       case when t.booking_mode = 'daily' then ${closesAt}::timestamptz - ${opensAt}::timestamptz
			            else make_interval(mins => t.slot_minutes) end as step
			from generate_series(${opensAt}::timestamptz, ${closesAt}::timestamptz - interval '1 minute',
			     case when t.booking_mode = 'daily' then ${closesAt}::timestamptz - ${opensAt}::timestamptz
			          else make_interval(mins => t.slot_minutes) end) gs
		) g
		where s.is_active and t.is_active
		  ${filter.spaceTypeId ? sql`and s.space_type_id = ${filter.spaceTypeId}` : sql``}
		order by s.id, g.slot_start`);
	const { rows } = result as unknown as { rows: AvailabilityRow[] };
	return {
		closesAt,
		date: filter.date,
		opensAt,
		spaces: list.map((space) => ({
			...space,
			slots: rows
				.filter((row) => row.space_id === space.id)
				.map((row) => ({
					endsAt: new Date(row.ends_at),
					free: Math.max(0, Number(row.free)),
					startsAt: new Date(row.starts_at),
				})),
		})),
		timeZone: clock.timeZone,
	};
}
