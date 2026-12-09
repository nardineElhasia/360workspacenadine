/**
 * Pure booking-form rules shared by the booking form and 360 Assistant. The server
 * repeats every one of them; these only keep the interface from offering what it refuses.
 */
import { z } from "zod";

import type { SpaceType } from "./new-booking";

/** Client check of the booking date (the server repeats it): a real date inside the booking window. */
/** Last bookable day: today plus the type's advance window (default 14 days). */
export function lastBookingDate(today: string, maxAdvanceDays = 14) {
	const limit = new Date(`${today}T12:00:00Z`);
	limit.setUTCDate(limit.getUTCDate() + maxAdvanceDays);
	return limit.toISOString().slice(0, 10);
}

export function bookingDateSchema(today: string, last: string) {
	return z.iso
		.date({ error: "invalid" })
		.refine((value) => value >= today, { error: "past" })
		.refine((value) => value <= last, { error: "tooFar" });
}

/** Lengths allowed for a slot type starting at `slotIndex`, limited to consecutive free slots. */
export function lengthOptions(
	type: Pick<SpaceType, "maxMinutes" | "minMinutes" | "slotMinutes">,
	slots: { free: number }[],
	slotIndex: number
) {
	const step = type.slotMinutes ?? 60;
	const min = Math.max(step, type.minMinutes ?? step);
	const max = type.maxMinutes ?? step * slots.length;
	const options: number[] = [];
	for (let count = 1; slotIndex + count <= slots.length; count += 1) {
		const minutes = count * step;
		if (minutes > max || (slots[slotIndex + count - 1]?.free ?? 0) <= 0) {
			break;
		}
		if (minutes >= min) {
			options.push(minutes);
		}
	}
	return options;
}
