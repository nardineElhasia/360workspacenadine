const MINUTE_MS = 60_000;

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
		Number(parts.find((part) => part.type === type)?.value ?? 0);
	const wall = Date.UTC(
		get("year"),
		get("month") - 1,
		get("day"),
		get("hour"),
		get("minute"),
		get("second")
	);
	return wall - Math.floor(instant / 1000) * 1000;
}

/**
 * Wall-clock date ("YYYY-MM-DD") and time ("HH:MM") on the business clock → UTC instant,
 * the same conversion the server uses (so slot alignment matches).
 */
export function zonedToDate(date: string, time: string, timeZone: string) {
	const [year, month, day] = date.split("-").map(Number);
	const [hours, minutes] = time.split(":").map(Number);
	const wall =
		Date.UTC(year ?? 0, (month ?? 1) - 1, day ?? 1) +
		((hours ?? 0) * 60 + (minutes ?? 0)) * MINUTE_MS;
	let instant = wall - offsetAt(wall, timeZone);
	instant = wall - offsetAt(instant, timeZone);
	return new Date(instant);
}

/** "HH:MM" of an instant on the business clock. */
export function zonedTime(value: string | Date, timeZone: string) {
	return new Intl.DateTimeFormat("en-GB", {
		hour: "2-digit",
		hourCycle: "h23",
		minute: "2-digit",
		timeZone,
	}).format(new Date(value));
}
