import type { Database } from "@360workspacenadine/db";
import {
	account,
	session,
	user,
	verification,
} from "@360workspacenadine/db/schema/auth";
import { drizzleAdapter } from "@better-auth/drizzle-adapter/relations-v2";
import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { admin as adminPlugin } from "better-auth/plugins";

import { ac, roles } from "./permissions";
import {
	MAX_PASSWORD_LENGTH,
	MIN_PASSWORD_LENGTH,
	signUpBodySchema,
} from "./sign-up-schema";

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

/**
 * Zod gate for self-registration: runs before Better Auth touches the database, so invalid
 * input never reaches it. Errors list every invalid field (`fields`) for the form.
 */
const validateSignUp = createAuthMiddleware(async (ctx) => {
	if (ctx.path !== "/sign-up/email") {
		return;
	}
	const parsed = await signUpBodySchema.safeParseAsync(ctx.body ?? {});
	if (parsed.success) {
		return;
	}
	const fields: Record<string, string> = {};
	for (const issue of parsed.error.issues) {
		const key = String(issue.path[0] ?? "body");
		fields[key] ??= issue.message;
	}
	throw new APIError("BAD_REQUEST", {
		code: "VALIDATION_ERROR",
		fields,
		message: Object.values(fields).join(". "),
	});
});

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
		emailAndPassword: {
			enabled: true,
			maxPasswordLength: MAX_PASSWORD_LENGTH,
			minPasswordLength: MIN_PASSWORD_LENGTH,
		},
		hooks: { before: validateSignUp },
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
