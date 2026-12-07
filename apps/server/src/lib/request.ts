import type { Context } from "hono";

import type { AppEnv } from "../context";
import { AppError } from "./errors";

/** First address of X-Forwarded-For (set by the reverse proxy), for audit rows. */
export const clientIp = (c: Context<AppEnv>) =>
	c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ?? null;

/** JSON body, or an empty object when the request has none. */
export const optionalJson = async (c: Context<AppEnv>): Promise<unknown> =>
	await c.req.json().catch(() => ({}));

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Route id that must be a UUID; anything else cannot exist, so it is a 404, never a DB error. */
export function uuidParam(c: Context<AppEnv>, what: string, name = "id") {
	const value = c.req.param(name) ?? "";
	if (!UUID.test(value)) {
		throw new AppError(404, "NOT_FOUND", `${what} not found`);
	}
	return value;
}
