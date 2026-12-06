import { type Role, roles } from "@360workspacenadine/auth/permissions";
import type { Context, MiddlewareHandler } from "hono";

import type { AppEnv, SessionUser } from "../context";
import { AppError } from "../lib/errors";

type Permissions = Parameters<(typeof roles)["admin"]["authorize"]>[0];

/** Loads the Better Auth session (if any) into the context. */
export const loadSession: MiddlewareHandler<AppEnv> = async (c, next) => {
	const result = await c.var.deps.auth.api.getSession({
		headers: c.req.raw.headers,
	});
	c.set("user", result?.user ?? null);
	c.set("session", result?.session ?? null);
	await next();
};

export function currentUser(c: Context<AppEnv>): SessionUser {
	const { user } = c.var;
	if (!user) {
		throw new AppError(401, "UNAUTHENTICATED", "Sign in required");
	}
	return user;
}

const isRole = (value: string): value is Role => value in roles;

/** Signed in, not banned and approved by an admin. */
export function approvedUser(c: Context<AppEnv>): SessionUser & { role: Role } {
	const user = currentUser(c);
	if (user.banned) {
		throw new AppError(403, "FORBIDDEN", "This account is suspended");
	}
	if (user.approvalStatus !== "approved") {
		throw new AppError(
			403,
			"ACCOUNT_NOT_APPROVED",
			"Your account is waiting for approval"
		);
	}
	const role = user.role ?? "";
	if (!isRole(role)) {
		throw new AppError(403, "FORBIDDEN", "Permission denied");
	}
	return { ...user, role };
}

export function hasPermission(role: Role, permissions: Permissions): boolean {
	return roles[role].authorize(permissions).success;
}

/** Route guard: approved user whose role grants all the given permissions. */
export const requirePermission =
	(permissions: Permissions): MiddlewareHandler<AppEnv> =>
	async (c, next) => {
		const user = approvedUser(c);
		if (!hasPermission(user.role, permissions)) {
			throw new AppError(403, "FORBIDDEN", "Permission denied");
		}
		await next();
	};

/** Route guard: approved user of any role. */
export const requireApproved: MiddlewareHandler<AppEnv> = async (c, next) => {
	approvedUser(c);
	await next();
};
