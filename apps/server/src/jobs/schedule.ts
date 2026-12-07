import type { Database } from "@360workspacenadine/db";

import { readSetting } from "./handlers";
import { enqueue } from "./queue";

const MINUTE = 60_000;

/** Frequent sweeps: one job per time bucket (UTC), so restarts and extra workers never duplicate them. */
const INTERVAL_SWEEPS = [
	{ everyMs: MINUTE, kind: "sweep.bookings" },
	{ everyMs: 5 * MINUTE, kind: "sweep.subscriptions" },
] as const;

/** Daily jobs at a local business time (timezone setting, default Africa/Tripoli). */
const DAILY_JOBS = [
	{ at: "03:00", kind: "daily.qr-cleanup" },
	{ at: "03:30", kind: "daily.guest-privacy" },
	{ at: "09:00", kind: "daily.renewal-reminders" },
] as const;

/** Local calendar date and time (YYYY-MM-DD, HH:MM) of an instant in a time zone. */
export function localDateTime(now: Date, timeZone: string) {
	const parts = Object.fromEntries(
		new Intl.DateTimeFormat("en-CA", {
			day: "2-digit",
			hour: "2-digit",
			hourCycle: "h23",
			minute: "2-digit",
			month: "2-digit",
			timeZone,
			year: "numeric",
		})
			.formatToParts(now)
			.map((part) => [part.type, part.value])
	);
	return {
		date: `${parts.year}-${parts.month}-${parts.day}`,
		time: `${parts.hour}:${parts.minute}`,
	};
}

/** Enqueues every job that is due at `now`. Safe to call from any number of processes. */
export async function scheduleDue(db: Database, now = new Date()) {
	const timeZone = await readSetting(db, "timezone", "Africa/Tripoli");
	const keys: string[] = [];
	for (const sweep of INTERVAL_SWEEPS) {
		const bucket = new Date(
			Math.floor(now.getTime() / sweep.everyMs) * sweep.everyMs
		);
		keys.push(`${sweep.kind}:${bucket.toISOString()}`);
	}
	const local = localDateTime(now, timeZone);
	for (const daily of DAILY_JOBS) {
		if (local.time >= daily.at) {
			keys.push(`${daily.kind}:${local.date}`);
		}
	}
	const inserted = await Promise.all(
		keys.map((dedupeKey) =>
			enqueue(db, {
				dedupeKey,
				kind: dedupeKey.slice(0, dedupeKey.indexOf(":")),
				runAt: now,
			})
		)
	);
	return keys.filter((_, i) => inserted[i]);
}
