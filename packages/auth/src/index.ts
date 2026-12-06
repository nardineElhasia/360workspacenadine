import type { Database } from "@360workspacenadine/db";
import {
	account,
	session,
	user,
	verification,
} from "@360workspacenadine/db/schema/auth";
import { drizzleAdapter } from "@better-auth/drizzle-adapter/relations-v2";
import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { admin as adminPlugin } from "better-auth/plugins";

import { ac, roles } from "./permissions";

export interface AuthConfig {
	BETTER_AUTH_SECRET: string;
	BETTER_AUTH_URL: string;
	CORS_ORIGIN: string;
}

const PHONE_PATTERN = /^\+?[0-9]{7,15}$/;
const PHONE_SEPARATORS = /[\s-]/g;
const LOCALES = new Set(["ar", "en"]);

function normalizePhone(value: unknown): string {
	const phone =
		typeof value === "string"
			? value.trim().replaceAll(PHONE_SEPARATORS, "")
			: "";
	if (!PHONE_PATTERN.test(phone)) {
		throw new APIError("BAD_REQUEST", { message: "Invalid phone number" });
	}
	return phone;
}

function checkLocale(value: unknown): string {
	if (typeof value !== "string" || !LOCALES.has(value)) {
		throw new APIError("BAD_REQUEST", { message: "Invalid locale" });
	}
	return value;
}

/** Normalizes and validates the extra profile fields Better Auth accepts on sign-up. */
const validateProfileInput = (input: Record<string, unknown>) => ({
	locale: checkLocale(input.locale ?? "ar"),
	phone: normalizePhone(input.phone),
});

/** Same checks for partial updates (e.g. /update-user), only for the fields being changed. */
function validateProfileUpdate<T extends Record<string, unknown>>(data: T): T {
	const checked: Record<string, unknown> = { ...data };
	if ("phone" in data) {
		checked.phone = normalizePhone(data.phone);
	}
	if ("locale" in data) {
		checked.locale = checkLocale(data.locale);
	}
	return checked as T;
}

export function createAuth(
	env: AuthConfig,
	database: Database,
	desktopOrigins: readonly string[] = [],
	options: { rateLimit?: boolean } = {}
) {
	return betterAuth({
		advanced: {
			defaultCookieAttributes: {
				httpOnly: true,
				sameSite: "lax",
				secure: true,
			},
		},
		baseURL: env.BETTER_AUTH_URL,
		database: drizzleAdapter(database, {
			provider: "pg",
			schema: { account, session, user, verification },
		}),
		databaseHooks: {
			user: {
				create: {
					// Self-registered subscribers wait for approval; staff created by an admin are approved.
					before: (newUser) =>
						Promise.resolve({
							data: {
								...newUser,
								...validateProfileInput(newUser),
								approvalStatus:
									newUser.role && newUser.role !== "subscriber"
										? "approved"
										: "pending",
							},
						}),
				},
				update: {
					before: (data) =>
						Promise.resolve({ data: validateProfileUpdate(data) }),
				},
			},
		},
		emailAndPassword: { enabled: true, minPasswordLength: 10 },
		plugins: [
			adminPlugin({
				ac,
				adminRoles: ["admin"],
				defaultRole: "subscriber",
				roles,
			}),
		],
		rateLimit: { enabled: options.rateLimit ?? true, max: 100, window: 60 },
		secret: env.BETTER_AUTH_SECRET,
		trustedOrigins: [env.CORS_ORIGIN, ...desktopOrigins],
		user: {
			additionalFields: {
				approvalStatus: {
					defaultValue: "pending",
					input: false,
					required: false,
					type: "string",
				},
				locale: { defaultValue: "ar", required: false, type: "string" },
				phone: { required: true, type: "string", unique: true },
			},
		},
	});
}

export type Auth = ReturnType<typeof createAuth>;
export type Session = Auth["$Infer"]["Session"];
