import type { MiddlewareHandler } from "hono";

import { AppError } from "./errors";

interface Window {
	count: number;
	resetAt: number;
}

/**
 * Fixed-window in-memory rate limiter keyed by client IP (single-instance deployment).
 * Replace with a shared store if the API ever runs on more than one process.
 */
export function rateLimit(options: {
	max: number;
	windowMs: number;
}): MiddlewareHandler {
	const windows = new Map<string, Window>();
	return async (c, next) => {
		const ip =
			c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ??
			c.req.header("x-real-ip") ??
			"local";
		const now = Date.now();
		const current = windows.get(ip);
		const window =
			current && current.resetAt > now
				? current
				: { count: 0, resetAt: now + options.windowMs };
		window.count += 1;
		windows.set(ip, window);
		if (windows.size > 10_000) {
			for (const [key, value] of windows) {
				if (value.resetAt <= now) {
					windows.delete(key);
				}
			}
		}
		if (window.count > options.max) {
			c.header("Retry-After", String(Math.ceil((window.resetAt - now) / 1000)));
			throw new AppError(429, "RATE_LIMITED", "Too many requests");
		}
		await next();
	};
}
