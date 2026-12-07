import type { Database } from "@360workspacenadine/db";

import { readSetting } from "../jobs/handlers";

export const MINUTE_MS = 60_000;
export const DAY_MS = 86_400_000;

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

export interface BusinessClock {
	closeMinutes: number;
	openMinutes: number;
	timeZone: string;
}

const minutesOf = (value: string) => {
	const match = TIME.exec(value);
	if (!match) {
		throw new Error(`Invalid time setting ${value}`);
	}
	return Number(match[1]) * 60 + Number(match[2]);
};

/** Opening hours and timezone from settings (business data, never hard-coded). */
export async function businessClock(db: Database): Promise<BusinessClock> {
	const hours = await readSetting(db, "openingHours", {
		end: "22:00",
		start: "08:00",
	});
	const timeZone = await readSetting(db, "timezone", "Africa/Tripoli");
	return {
		closeMinutes: minutesOf(hours.end),
		openMinutes: minutesOf(hours.start),
		timeZone,
	};
}

/** Offset (ms) of `timeZone` from UTC at the given instant. */
function offsetAt(instant: number, timeZone: string) {
	const parts = new Intl.DateTimeFormat("en-US", {
		day: "2-digit",
		hour: "2-digit",
		hourCycle: "h23",
		minute: "2-digit",
		month: "2-digit",
		second: "2-digit",
		timeZone,
		year: "numeric",
	}).formatToParts(new Date(instant));
	const get = (type: string) =>
		Number(parts.find((part) => part.type === type)?.value);
	const asUtc = Date.UTC(
		get("year"),
		get("month") - 1,
		get("day"),
		get("hour"),
		get("minute"),
		get("second")
	);
	return asUtc - Math.floor(instant / 1000) * 1000;
}

/** UTC instant of a local wall-clock time (date "YYYY-MM-DD", minutes after midnight). */
export function localToUtc(date: string, minutes: number, timeZone: string) {
	const [year, month, day] = date.split("-").map(Number);
	const wall =
		Date.UTC(year ?? 0, (month ?? 1) - 1, day ?? 1) + minutes * MINUTE_MS;
	let instant = wall - offsetAt(wall, timeZone);
	instant = wall - offsetAt(instant, timeZone);
	return new Date(instant);
}

/** Local calendar date ("YYYY-MM-DD") of an instant. */
export function localDate(instant: Date, timeZone: string) {
	return new Intl.DateTimeFormat("en-CA", {
		day: "2-digit",
		month: "2-digit",
		timeZone,
		year: "numeric",
	}).format(instant);
}

/** Opening and closing instants of a local business day. */
export const openingWindow = (date: string, clock: BusinessClock) => ({
	closesAt: localToUtc(date, clock.closeMinutes, clock.timeZone),
	opensAt: localToUtc(date, clock.openMinutes, clock.timeZone),
});
