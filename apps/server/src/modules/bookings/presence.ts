/**
 * Space-level presence: check-in to a booked space (after building entry), check-out,
 * paid extension through the capacity engine, and staff "vacate". Building entry and exit
 * live in the access module; leaving the building also leaves every space.
 */
import { bookings } from "@360workspacenadine/db/schema/bookings";
import { spaceTypes } from "@360workspacenadine/db/schema/catalog";
import { eq } from "drizzle-orm";

import type { AppDeps } from "../../context";
import {
	notify,
	type Transaction,
	withTransaction,
	writeAudit,
} from "../../lib/db";
import { AppError, notFound } from "../../lib/errors";
import { leaveSpaces } from "../../lib/overtime";
import { setting } from "../../lib/settings";
import {
	businessClock,
	localDate,
	MINUTE_MS,
	openingWindow,
} from "../../lib/time";
import { lockOwner, openVisit } from "../access/service";
import type { Actor } from "./service";

const conflict = (message: string) => new AppError(409, "CONFLICT", message);

async function lockBooking(tx: Transaction, id: string, actor: Actor) {
	const [found] = await tx
		.select({ guestId: bookings.guestId, userId: bookings.userId })
		.from(bookings)
		.where(eq(bookings.id, id));
	if (!(found && (actor.staff || found.userId === actor.id))) {
		throw notFound("Booking");
	}
	const owner = {
		guestId: found.guestId ?? undefined,
		userId: found.userId ?? undefined,
	};
	// Lock order everywhere: person, then booking.
	await lockOwner(tx, owner);
	const [row] = await tx
		.select({ booking: bookings, type: spaceTypes })
		.from(bookings)
		.innerJoin(spaceTypes, eq(spaceTypes.id, bookings.spaceTypeId))
		.where(eq(bookings.id, id))
		.for("update", { of: bookings });
	if (!row) {
		throw notFound("Booking");
	}
	return { ...row, owner };
}

const audit = (
	tx: Transaction,
	actor: Actor,
	action: string,
	bookingId: string,
	data?: Record<string, unknown>
) =>
	actor.staff
		? writeAudit(tx, {
				action,
				actorId: actor.id,
				data,
				entityId: bookingId,
				entityType: "booking",
				ipAddress: actor.ipAddress,
			})
		: Promise.resolve();

/** Starts using the booked space: requires being inside the building (open visit). */
export async function checkIn({ db }: AppDeps, id: string, actor: Actor) {
	return await withTransaction(db, async (tx) => {
		const { booking, owner } = await lockBooking(tx, id, actor);
		if (booking.status !== "confirmed") {
			throw conflict(`A ${booking.status} booking cannot be checked in`);
		}
		const early = await setting<number>(tx, "booking.checkInEarlyMinutes", 15);
		const now = new Date();
		if (now.getTime() < booking.startsAt.getTime() - early * MINUTE_MS) {
			throw conflict(`Check-in opens ${early} minutes before the start`);
		}
		if (now >= booking.endsAt) {
			throw conflict("The booking has already ended");
		}
		if (!(await openVisit(tx, owner))) {
			throw conflict("Enter the building before checking in to a space");
		}
		const [row] = await tx
			.update(bookings)
			.set({ checkedInAt: now, status: "checked_in" })
			.where(eq(bookings.id, id))
			.returning();
		await audit(tx, actor, "booking.check_in", id);
		return row;
	});
}

/** Leaves the space now (overtime, if any, stops at this server time). */
export async function checkOut(
	{ db }: AppDeps,
	id: string,
	actor: Actor,
	vacate = false
) {
	return await withTransaction(db, async (tx) => {
		const { booking, owner } = await lockBooking(tx, id, actor);
		if (booking.status !== "checked_in") {
			throw conflict(`A ${booking.status} booking is not in use`);
		}
		const reason = actor.staff ? "staff" : "vacated";
		const result = await leaveSpaces(
			tx,
			owner,
			new Date(),
			reason,
			actor.id,
			id
		);
		await audit(tx, actor, vacate ? "booking.vacate" : "booking.check_out", id);
		if (vacate && booking.userId) {
			await notify(tx, booking.userId, "overtime_vacate", {
				bookingId: id,
				byStaff: true,
			});
		}
		return { bookingId: id, overtime: result.sessions[0] ?? null };
	});
}

/**
 * Extends a booking in use by `minutes`: reserves capacity through the booking engine
 * (the capacity trigger refuses a full space), bounded by the snapshotted maximum and the
 * closing time. Time beyond the original end is billed at the snapshotted overtime rate.
 */
export async function extendBooking(
	{ db }: AppDeps,
	id: string,
	minutes: number,
	actor: Actor
) {
	const clock = await businessClock(db);
	return await withTransaction(db, async (tx) => {
		const { booking, type } = await lockBooking(tx, id, actor);
		if (booking.status !== "checked_in") {
			throw conflict("Only a booking in use can be extended");
		}
		const terms = booking.overtimeTerms;
		if (!terms) {
			throw conflict("No approved overtime tariff applies to this booking");
		}
		const slot = type.slotMinutes ?? 1;
		if (minutes % slot !== 0) {
			throw new AppError(
				400,
				"BOOKING_RULE",
				`Extensions follow ${slot}-minute slots`
			);
		}
		const originalEndsAt = booking.originalEndsAt ?? booking.endsAt;
		const endsAt = new Date(booking.endsAt.getTime() + minutes * MINUTE_MS);
		const extended = (endsAt.getTime() - originalEndsAt.getTime()) / MINUTE_MS;
		if (
			terms.maxExtensionMinutes !== null &&
			extended > terms.maxExtensionMinutes
		) {
			throw conflict(
				`Extensions are limited to ${terms.maxExtensionMinutes} minutes`
			);
		}
		const { closesAt } = openingWindow(
			localDate(booking.startsAt, clock.timeZone),
			clock
		);
		if (endsAt > closesAt) {
			throw conflict("Extensions cannot go past closing time");
		}
		const [row] = await tx
			.update(bookings)
			.set({ endsAt, originalEndsAt })
			.where(eq(bookings.id, id))
			.returning();
		await audit(tx, actor, "booking.extend", id, { minutes });
		return {
			booking: row,
			extendedMinutes: extended,
			rateDirhamPerHour: terms.rateDirhamPerHour,
		};
	});
}
