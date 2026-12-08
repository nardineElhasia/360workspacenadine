import { getConnInfo } from "@hono/node-server/conninfo";
import type { MiddlewareHandler } from "hono";

const UNKNOWN = "unknown";

/**
 * The client address, given the X-Forwarded-For chain and the TCP peer. Each trusted proxy
 * hop appends the address it received from, so only the last `trustedHops` entries can be
 * believed; anything further left is client-supplied and may be forged.
 */
export function resolveClientIp(
	forwardedFor: string | undefined,
	socketIp: string | undefined,
	trustedHops: number
): string {
	const chain = [
		...(forwardedFor ?? "")
			.split(",")
			.map((part) => part.trim())
			.filter(Boolean),
		socketIp ?? UNKNOWN,
	];
	return chain[Math.max(0, chain.length - 1 - trustedHops)] ?? UNKNOWN;
}

function socketAddress(c: Parameters<MiddlewareHandler>[0]) {
	try {
		return getConnInfo(c).remote.address;
	} catch {
		// In-process requests (tests) have no socket.
	}
}

/**
 * Replaces any client-supplied X-Forwarded-For / X-Real-IP with the one trusted client
 * address, before rate limiters, Better Auth and audit logs read it.
 */
export const normalizeClientIp =
	(trustedHops: number): MiddlewareHandler =>
	async (c, next) => {
		const ip = resolveClientIp(
			c.req.header("x-forwarded-for"),
			socketAddress(c),
			trustedHops
		);
		const headers = new Headers(c.req.raw.headers);
		headers.set("x-forwarded-for", ip);
		headers.delete("x-real-ip");
		const { body, method } = c.req.raw;
		c.req.raw = new Request(c.req.raw.url, {
			body,
			headers,
			method,
			signal: c.req.raw.signal,
			...(body ? { duplex: "half" } : {}),
		} as RequestInit);
		await next();
	};
