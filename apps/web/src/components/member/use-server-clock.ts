"use client";

import { useEffect, useMemo, useState } from "react";

const TICK_MS = 1000;

/**
 * Current time on the server's clock, ticking every second. `serverTime` is the server's
 * timestamp from the last response; the device clock only measures elapsed time, so a
 * wrong phone clock cannot change countdowns or overtime figures.
 */
export function useServerNow(serverTime: string | Date | undefined) {
	const offset = useMemo(
		() => (serverTime ? new Date(serverTime).getTime() - Date.now() : 0),
		[serverTime]
	);
	const [now, setNow] = useState(() => Date.now() + offset);
	useEffect(() => {
		setNow(Date.now() + offset);
		const timer = window.setInterval(
			() => setNow(Date.now() + offset),
			TICK_MS
		);
		return () => window.clearInterval(timer);
	}, [offset]);
	return now;
}

/** "1:02:05" / "4:09" style countdown from a number of seconds (never negative). */
export function clockText(totalSeconds: number) {
	const seconds = Math.max(0, Math.floor(totalSeconds));
	const h = Math.floor(seconds / 3600);
	const m = Math.floor((seconds % 3600) / 60);
	const s = seconds % 60;
	const pad = (value: number) => String(value).padStart(2, "0");
	return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}
