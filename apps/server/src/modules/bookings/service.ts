import { normalizeLibyanPhone } from "@360workspacenadine/auth/validation";
import { user } from "@360workspacenadine/db/schema/auth";
import {
	charges,
	creditLedger,
	payments,
	subscriptions,
} from "@360workspacenadine/db/schema/billing";
import { bookings } from "@360workspacenadine/db/schema/bookings";
import { spaces, spaceTypes } from "@360workspacenadine/db/schema/catalog";
import { guests } from "@360workspacenadine/db/schema/guests";
import {
	and,
	asc,
	desc,
	eq,
	gt,
	gte,
	ilike,
	inArray,
	isNull,
	lt,
	lte,
	or,
	sql,
} from "drizzle-orm";

import type { AppDeps } from "../../context";
import {
	notify,
	type Transaction,
	withTransaction,
	writeAudit,
} from "../../lib/db";
import { AppError, notFound } from "../../lib/errors";
import { financialForbidden, type StaffPermission } from "../../lib/financial";
import { resolveOvertimeTerms } from "../../lib/overtime";
import { guestPolicy } from "../../lib/settings";
import { assertMayBook } from "../../lib/standing";
import {
	type BusinessClock,
	businessClock,
	DAY_MS,
	localDate,
	MINUTE_MS,
	openingWindow,
} from "../../lib/time";
import { discountCharge } from "../charges/service";
import { guestPrice } from "../pricing/service";

export interface Actor {
	id: string;
	ipAddress: string | null;
	/** Admins are not bound by the receptionist discount limit. */
	isAdmin?: boolean;
	/** Staff permissions held (admins: all); needed for guest payments and discounts. */
	permissions?: ReadonlySet<StaffPermission>;
	/** Staff acting with booking:*-any (reception rules), or the owner acting for themself. */
	staff: boolean;
}

export interface PeriodInput {
	date?: string;
	endsAt?: Date;
	startsAt?: Date;
}

export interface GuestPayment {
	amountDirham: number;
	method: "cash" | "bank_transfer" | "card_terminal";
	reference?: string;
}

type SpaceType = typeof spaceTypes.$inferSelect;
type Booking = typeof bookings.$inferSelect;

const rule = (message: string) => new AppError(400, "BOOKING_RULE", message);
const conflict = (code: "BOOKING_LIMIT" | "CONFLICT", message: string) =>
	new AppError(409, code, message);

/**
 * The guest's receivable at the administrator's price (day pass for daily spaces, hourly
 * room fee for slot spaces). Optional discount (`charge.discount`, bounded by
 * the receptionist's `staff_discount_limits` ceiling) and payment (`payment.record` when it
 * settles the amount due, `payment.installment` otherwise) in the same transaction.
 */
async function guestCharge(
	tx: Transaction,
	booking: Booking,
	type: SpaceType,
	input: CreateInput,
	actor: Actor
) {
	const price = await guestPrice(
		tx,
		{ id: booking.spaceId, spaceTypeId: type.id },
		type.bookingMode,
		booking
	);
	const held = actor.permissions ?? new Set<StaffPermission>();
	const [charge] = await tx
		.insert(charges)
		.values({
			amountDirham: price.priceDirham,
			bookingId: booking.id,
			createdBy: actor.id,
			description:
				type.bookingMode === "daily"
					? "Guest day pass"
					: `Guest room ${price.minutes} min (${price.units} × ${price.rate.unitMinutes} min)`,
			guestId: booking.guestId,
			guestRateId: price.rate.id,
			kind: price.kind,
		})
		.returning({ amountDirham: charges.amountDirham, id: charges.id });
	if (!charge) {
		throw new Error("Charge insert returned no row");
	}
	const discount = input.discountDirham ?? 0;
	if (discount > 0) {
		if (!input.discountReason) {
			throw rule("A discount needs a reason");
		}
		await discountCharge(
			tx,
			{ ...charge, discountDirham: 0 },
			discount,
			input.discountReason,
			{
				id: actor.id,
				ipAddress: actor.ipAddress,
				isAdmin: actor.isAdmin ?? false,
				permissions: held,
			}
		);
	}
	if (input.payment) {
		const due = price.priceDirham - discount;
		const needed =
			input.payment.amountDirham === due
				? "payment.record"
				: "payment.installment";
		if (!held.has(needed)) {
			throw financialForbidden();
		}
		await tx.insert(payments).values({
			amountDirham: input.payment.amountDirham,
			chargeId: charge?.id,
			method: input.payment.method,
			note: "guest booking",
			receivedBy: actor.id,
			reference: input.payment.reference,
		});
	}
}

/** Turns the request into a period that follows the space type's schedule and opening hours. */
export function resolvePeriod(
	type: SpaceType,
	input: PeriodInput,
	clock: BusinessClock
) {
	if (type.bookingMode === "daily") {
		if (!input.date) {
			throw rule("Daily spaces are booked by date");
		}
		const { closesAt, opensAt } = openingWindow(input.date, clock);
		return { endsAt: closesAt, startsAt: opensAt };
	}
	const { endsAt, startsAt } = input;
	if (!(startsAt && endsAt)) {
		throw rule("Slot spaces need startsAt and endsAt");
	}
	if (endsAt <= startsAt) {
		throw rule("endsAt must be after startsAt");
	}
	const { closesAt, opensAt } = openingWindow(
		localDate(startsAt, clock.timeZone),
		clock
	);
	if (startsAt < opensAt || endsAt > closesAt) {
		throw rule("The booking must be within opening hours of one day");
	}
	const slotMs = (type.slotMinutes ?? 1) * MINUTE_MS;
	if (
		(startsAt.getTime() - opensAt.getTime()) % slotMs !== 0 ||
		(endsAt.getTime() - startsAt.getTime()) % slotMs !== 0
	) {
		throw rule(`Bookings follow ${type.slotMinutes}-minute slots`);
	}
	const minutes = (endsAt.getTime() - startsAt.getTime()) / MINUTE_MS;
	if (type.minMinutes !== null && minutes < type.minMinutes) {
		throw rule(`The minimum is ${type.minMinutes} minutes`);
	}
	if (type.maxMinutes !== null && minutes > type.maxMinutes) {
		throw rule(`The maximum is ${type.maxMinutes} minutes`);
	}
	return { endsAt, startsAt };
}

async function loadSpace(tx: Transaction, spaceId: string) {
	const [row] = await tx
		.select({ space: spaces, type: spaceTypes })
		.from(spaces)
		.innerJoin(spaceTypes, eq(spaceTypes.id, spaces.spaceTypeId))
		.where(eq(spaces.id, spaceId));
	if (!row) {
		throw notFound("Space");
	}
	if (!(row.space.isActive && row.type.isActive)) {
		throw conflict("CONFLICT", "This space is not bookable");
	}
	return row;
}

/** Locks the person, then the subscription that covers the whole period (lock order: user → subscription → space). */
async function lockMemberSubscription(
	tx: Transaction,
	userId: string,
	period: { endsAt: Date; startsAt: Date }
) {
	const [person] = await tx
		.select({
			approvalStatus: user.approvalStatus,
			banned: user.banned,
			role: user.role,
		})
		.from(user)
		.where(eq(user.id, userId))
		.for("update");
	if (!person) {
		throw notFound("User");
	}
	if (
		person.role !== "subscriber" ||
		person.approvalStatus !== "approved" ||
		person.banned
	) {
		throw conflict("CONFLICT", "Only approved subscribers can book");
	}
	const [subscription] = await tx
		.select()
		.from(subscriptions)
		.where(
			and(
				eq(subscriptions.userId, userId),
				eq(subscriptions.status, "active"),
				lte(subscriptions.startsAt, period.startsAt),
				gte(subscriptions.endsAt, period.endsAt)
			)
		)
		.orderBy(asc(subscriptions.startsAt))
		.limit(1)
		.for("update");
	if (!subscription) {
		throw new AppError(
			409,
			"NO_ACTIVE_SUBSCRIPTION",
			"No active subscription covers this time"
		);
	}
	return subscription;
}

async function activeBookingCount(tx: Transaction, userId: string) {
	const [row] = await tx
		.select({ n: sql<number>`count(*)::int` })
		.from(bookings)
		.where(
			and(
				eq(bookings.userId, userId),
				inArray(bookings.status, ["confirmed", "checked_in"]),
				gt(bookings.endsAt, sql`now()`)
			)
		);
	return row?.n ?? 0;
}

/** Subscription, plan advance window and active-booking limit of a member booking. */
async function memberRules(
	tx: Transaction,
	userId: string,
	period: { endsAt: Date; startsAt: Date },
	typeAdvanceDays: number
) {
	const subscription = await lockMemberSubscription(tx, userId, period);
	// Older snapshots may lack these keys: treat missing as "no limit".
	const limit = subscription.planSnapshot.maxActiveBookings ?? null;
	const maxAdvanceDays = subscription.planSnapshot.maxAdvanceDays ?? null;
	if (limit !== null && (await activeBookingCount(tx, userId)) >= limit) {
		throw conflict(
			"BOOKING_LIMIT",
			`Your plan allows ${limit} active bookings`
		);
	}
	return {
		advanceDays:
			maxAdvanceDays === null
				? typeAdvanceDays
				: Math.min(typeAdvanceDays, maxAdvanceDays),
		planId: subscription.planId as string | null,
		subscriptionId: subscription.id as string | null,
	};
}

/** A guest booking has no subscription; the guest record must be live (not merged or anonymized). */
async function requireLiveGuest(
	tx: Transaction,
	guestId: string | undefined,
	spaceTypeId: string
) {
	const policy = await guestPolicy(tx);
	if (
		policy.allowedSpaceTypeIds &&
		!policy.allowedSpaceTypeIds.includes(spaceTypeId)
	) {
		throw conflict("CONFLICT", "Guests cannot book this type of space");
	}
	const [guest] = await tx
		.select({ id: guests.id })
		.from(guests)
		.where(
			and(
				eq(guests.id, guestId ?? ""),
				isNull(guests.mergedIntoId),
				isNull(guests.anonymizedAt)
			)
		);
	if (!guest) {
		throw notFound("Guest");
	}
	return null;
}

interface CreateInput extends PeriodInput {
	/** Reduction of the guest price; needs `charge.discount` (and the staff discount limit). */
	discountDirham?: number;
	discountReason?: string;
	guestId?: string;
	payment?: GuestPayment;
	rescheduledFromId?: string;
	spaceId: string;
	userId?: string;
}

/** Creates a booking and charges its credit in one transaction; capacity and overlap are enforced by the DB. */
async function createInTransaction(
	tx: Transaction,
	clock: BusinessClock,
	input: CreateInput,
	actor: Actor
): Promise<Booking> {
	const { space, type } = await loadSpace(tx, input.spaceId);
	const period = resolvePeriod(type, input, clock);
	const now = Date.now();
	const tooLate = actor.staff
		? period.endsAt.getTime() <= now
		: period.startsAt.getTime() <= now;
	if (tooLate) {
		throw rule("This time has already passed");
	}
	const beyond = (days: number) =>
		period.startsAt.getTime() > now + days * DAY_MS;
	if (beyond(type.maxAdvanceDays)) {
		throw rule(`Bookings open ${type.maxAdvanceDays} days in advance`);
	}
	if (input.userId && !input.rescheduledFromId) {
		// Unpaid-charges policy (admin-set): may pause new bookings, never existing ones.
		await assertMayBook(tx, input.userId);
	}
	const { advanceDays, planId, subscriptionId } = input.userId
		? await memberRules(tx, input.userId, period, type.maxAdvanceDays)
		: {
				advanceDays: type.maxAdvanceDays,
				planId: null,
				subscriptionId: await requireLiveGuest(tx, input.guestId, type.id),
			};
	if (beyond(advanceDays)) {
		throw rule(`Bookings open ${advanceDays} days in advance`);
	}
	const [booking] = await tx
		.insert(bookings)
		.values({
			createdBy: actor.id,
			endsAt: period.endsAt,
			guestId: input.guestId,
			overtimeTerms: await resolveOvertimeTerms(tx, {
				planId,
				spaceTypeId: type.id,
			}),
			rescheduledFromId: input.rescheduledFromId,
			source: actor.staff ? "reception" : "self",
			spaceId: space.id,
			startsAt: period.startsAt,
			subscriptionId,
			userId: input.userId,
		})
		.returning();
	if (!booking) {
		throw new Error("Booking insert returned no row");
	}
	if (subscriptionId && type.consumesCredit) {
		await tx.insert(creditLedger).values({
			actorId: actor.id,
			bookingId: booking.id,
			creditType: type.consumesCredit,
			delta: -(
				(period.endsAt.getTime() - period.startsAt.getTime()) /
				MINUTE_MS
			),
			reason: "usage",
			subscriptionId,
		});
	}
	if (input.guestId) {
		await guestCharge(tx, booking, type, input, actor);
	}
	if (input.userId) {
		await notify(tx, input.userId, "booking_confirmed", {
			bookingId: booking.id,
			endsAt: booking.endsAt,
			spaceId: space.id,
			startsAt: booking.startsAt,
		});
	}
	if (actor.staff) {
		await writeAudit(tx, {
			action: "booking.create",
			actorId: actor.id,
			data: {
				discountDirham: input.discountDirham,
				discountReason: input.discountReason,
				guestId: input.guestId,
				payment: input.payment,
				userId: input.userId,
			},
			entityId: booking.id,
			entityType: "booking",
			ipAddress: actor.ipAddress,
		});
	}
	return booking;
}

export async function createBooking(
	{ db }: AppDeps,
	input: CreateInput,
	actor: Actor
) {
	const clock = await businessClock(db);
	return await withTransaction(db, (tx) =>
		createInTransaction(tx, clock, input, actor)
	);
}

/** Reverses what the booking consumed, once (unique index), onto a live subscription only. */
async function restoreCredit(
	tx: Transaction,
	bookingId: string,
	subscriptionId: string,
	inTime: boolean,
	actor: Actor
) {
	const [subscription] = await tx
		.select({ status: subscriptions.status })
		.from(subscriptions)
		.where(eq(subscriptions.id, subscriptionId))
		.for("update");
	if (
		!(subscription?.status === "active" || subscription?.status === "suspended")
	) {
		return 0;
	}
	const usage = await tx
		.select({
			consumed: sql<number>`(-sum(${creditLedger.delta}))::int`,
			creditType: creditLedger.creditType,
		})
		.from(creditLedger)
		.where(
			and(
				eq(creditLedger.bookingId, bookingId),
				eq(creditLedger.reason, "usage")
			)
		)
		.groupBy(creditLedger.creditType);
	let restored = 0;
	for (const { consumed, creditType } of usage) {
		if (consumed > 0) {
			// biome-ignore lint/performance/noAwaitInLoops: at most one credit type per booking.
			await tx.insert(creditLedger).values({
				actorId: actor.id,
				bookingId,
				creditType,
				delta: consumed,
				note: inTime ? "cancelled in time" : "late cancellation (policy)",
				reason: "reversal",
				subscriptionId,
			});
			restored += consumed;
		}
	}
	return restored;
}

/**
 * Cancels a confirmed booking once. Before the space type's deadline the consumed
 * credit is restored (a bounded, once-only reversal); after it, owners are refused and
 * staff may still cancel, restoring credit only if the type allows late restoration.
 */
async function cancelInTransaction(
	tx: Transaction,
	bookingId: string,
	reason: string | undefined,
	actor: Actor
) {
	const [row] = await tx
		.select({ booking: bookings, type: spaceTypes })
		.from(bookings)
		.innerJoin(spaceTypes, eq(spaceTypes.id, bookings.spaceTypeId))
		.where(eq(bookings.id, bookingId))
		.for("update", { of: bookings });
	if (!(row && (actor.staff || row.booking.userId === actor.id))) {
		throw notFound("Booking");
	}
	const { booking, type } = row;
	if (booking.status !== "confirmed") {
		throw conflict(
			"CONFLICT",
			`A ${booking.status} booking cannot be cancelled`
		);
	}
	const deadline =
		booking.startsAt.getTime() - type.cancellationDeadlineMinutes * MINUTE_MS;
	const inTime = Date.now() <= deadline;
	if (!(inTime || actor.staff)) {
		throw new AppError(
			409,
			"CANCELLATION_DEADLINE",
			`Cancellation closed ${type.cancellationDeadlineMinutes} minutes before the start`
		);
	}
	await tx
		.update(bookings)
		.set({
			cancelledAt: new Date(),
			cancelledBy: actor.id,
			cancelReason: reason,
			status: "cancelled",
		})
		.where(eq(bookings.id, booking.id));
	const restored =
		booking.subscriptionId && (inTime || type.lateCancellationRestoresCredit)
			? await restoreCredit(
					tx,
					booking.id,
					booking.subscriptionId,
					inTime,
					actor
				)
			: 0;
	if (booking.userId) {
		await notify(tx, booking.userId, "booking_cancelled", {
			bookingId: booking.id,
			creditRestored: restored,
		});
	}
	if (actor.staff) {
		await writeAudit(tx, {
			action: "booking.cancel",
			actorId: actor.id,
			data: { inTime, reason, restored },
			entityId: booking.id,
			entityType: "booking",
			ipAddress: actor.ipAddress,
		});
	}
	return { booking, inTime, restored };
}

export async function cancelBooking(
	{ db }: AppDeps,
	bookingId: string,
	reason: string | undefined,
	actor: Actor
) {
	return await withTransaction(db, async (tx) => {
		const { inTime, restored } = await cancelInTransaction(
			tx,
			bookingId,
			reason,
			actor
		);
		return {
			...(await getBooking(tx, bookingId)),
			creditRestored: restored,
			inTime,
		};
	});
}

/** Moves a booking: cancel (same deadline rules) and create the linked replacement atomically. */
export async function rescheduleBooking(
	{ db }: AppDeps,
	bookingId: string,
	input: PeriodInput & { spaceId?: string },
	actor: Actor
) {
	const clock = await businessClock(db);
	return await withTransaction(db, async (tx) => {
		const { booking } = await cancelInTransaction(
			tx,
			bookingId,
			"rescheduled",
			actor
		);
		const spaceId = input.spaceId ?? booking.spaceId;
		const { space } = await loadSpace(tx, spaceId);
		if (space.spaceTypeId !== booking.spaceTypeId) {
			throw rule("A booking can only move to a space of the same type");
		}
		return await createInTransaction(
			tx,
			clock,
			{
				...input,
				guestId: booking.guestId ?? undefined,
				rescheduledFromId: booking.id,
				spaceId,
				userId: booking.userId ?? undefined,
			},
			actor
		);
	});
}

const bookingColumns = {
	cancelledAt: bookings.cancelledAt,
	cancelReason: bookings.cancelReason,
	createdAt: bookings.createdAt,
	endsAt: bookings.endsAt,
	guestId: bookings.guestId,
	id: bookings.id,
	rescheduledFromId: bookings.rescheduledFromId,
	source: bookings.source,
	spaceCode: spaces.code,
	spaceId: bookings.spaceId,
	spaceNameAr: spaces.nameAr,
	spaceNameEn: spaces.nameEn,
	startsAt: bookings.startsAt,
	status: bookings.status,
	subscriptionId: bookings.subscriptionId,
	userId: bookings.userId,
};

async function getBooking(tx: Transaction, id: string) {
	const [row] = await tx
		.select(bookingColumns)
		.from(bookings)
		.innerJoin(spaces, eq(spaces.id, bookings.spaceId))
		.where(eq(bookings.id, id));
	if (!row) {
		throw notFound("Booking");
	}
	return row;
}

const LIST_LIMIT = 200;

export async function listBookings(
	{ db }: AppDeps,
	filter: {
		from: Date;
		guestId?: string;
		spaceId?: string;
		status?: Booking["status"];
		to: Date;
		userId?: string;
	}
) {
	return await db
		.select({
			...bookingColumns,
			// Who the booking is for (member or guest), for the reception list.
			personName: sql<
				string | null
			>`coalesce(${user.name}, ${guests.fullName})`,
		})
		.from(bookings)
		.innerJoin(spaces, eq(spaces.id, bookings.spaceId))
		.leftJoin(user, eq(user.id, bookings.userId))
		.leftJoin(guests, eq(guests.id, bookings.guestId))
		.where(
			and(
				lt(bookings.startsAt, filter.to),
				gt(bookings.endsAt, filter.from),
				filter.userId ? eq(bookings.userId, filter.userId) : undefined,
				filter.guestId ? eq(bookings.guestId, filter.guestId) : undefined,
				filter.spaceId ? eq(bookings.spaceId, filter.spaceId) : undefined,
				filter.status ? eq(bookings.status, filter.status) : undefined
			)
		)
		.orderBy(desc(bookings.startsAt))
		.limit(LIST_LIMIT);
}

export async function createGuest(
	{ db }: AppDeps,
	input: { email?: string; fullName: string; notes?: string; phone?: string },
	actor: { id: string; ipAddress: string | null }
) {
	return await withTransaction(db, async (tx) => {
		const [guest] = await tx
			.insert(guests)
			.values({ ...input, createdBy: actor.id })
			.returning();
		if (!guest) {
			throw new Error("Guest insert returned no row");
		}
		await writeAudit(tx, {
			action: "guest.create",
			actorId: actor.id,
			entityId: guest.id,
			entityType: "guest",
			ipAddress: actor.ipAddress,
		});
		return guest;
	});
}

const GUEST_SEARCH_LIMIT = 20;
const LIKE_SPECIAL = /[\\%_]/g;

export async function searchGuests({ db }: AppDeps, query: string) {
	const pattern = `%${query.replaceAll(LIKE_SPECIAL, (c) => `\\${c}`)}%`;
	const phone = normalizeLibyanPhone(query);
	return await db
		.select({
			email: guests.email,
			fullName: guests.fullName,
			id: guests.id,
			phone: guests.phone,
		})
		.from(guests)
		.where(
			and(
				isNull(guests.mergedIntoId),
				isNull(guests.anonymizedAt),
				or(
					ilike(guests.fullName, pattern),
					ilike(guests.phone, pattern),
					phone ? eq(guests.phone, phone) : undefined
				)
			)
		)
		.orderBy(asc(guests.fullName))
		.limit(GUEST_SEARCH_LIMIT);
}
