/**
 * Wall-clock time on the business clock → ISO instant. Staff type times as the site sees
 * them (e.g. Africa/Tripoli), whatever time zone the reception computer is set to.
 */
const MINUTE_MS = 60_000;

function offsetMinutes(instant: number, timeZone: string) {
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
	const asUtc = Date.UTC(
		get("year"),
		get("month") - 1,
		get("day"),
		get("hour"),
		get("minute"),
		get("second")
	);
	return Math.round((asUtc - instant) / MINUTE_MS);
}

/** `date` YYYY-MM-DD and `time` HH:MM in `timeZone` → ISO 8601 (UTC). */
export function zonedToIso(date: string, time: string, timeZone: string) {
	const [year, month, day] = date.split("-").map(Number);
	const [hour, minute] = time.split(":").map(Number);
	const wall = Date.UTC(
		year ?? 0,
		(month ?? 1) - 1,
		day ?? 1,
		hour ?? 0,
		minute ?? 0
	);
	let instant = wall - offsetMinutes(wall, timeZone) * MINUTE_MS;
	instant = wall - offsetMinutes(instant, timeZone) * MINUTE_MS;
	return new Date(instant).toISOString();
}

/** Start and end of a business day as ISO instants (for list filters). */
export function dayRange(date: string, days: number, timeZone: string) {
	const from = zonedToIso(date, "00:00", timeZone);
	const end = new Date(`${date}T00:00:00Z`);
	end.setUTCDate(end.getUTCDate() + days);
	const to = zonedToIso(end.toISOString().slice(0, 10), "00:00", timeZone);
	return { from, to };
}

/** HH:MM of an instant on the business clock. */
export function zonedTime(value: string | Date, timeZone: string) {
	return new Intl.DateTimeFormat("en-GB", {
		hour: "2-digit",
		hourCycle: "h23",
		minute: "2-digit",
		timeZone,
	}).format(new Date(value));
}
