import type { Database } from "@360workspacenadine/db";
import {
	account,
	session,
	user,
	verification,
} from "@360workspacenadine/db/schema/auth";
import { drizzleAdapter } from "@better-auth/drizzle-adapter/relations-v2";
import { betterAuth } from "better-auth";
import { admin as adminPlugin } from "better-auth/plugins";

import { ac, roles } from "./permissions";

export interface AuthConfig {
	BETTER_AUTH_SECRET: string;
	BETTER_AUTH_URL: string;
	CORS_ORIGIN: string;
}

export function createAuth(
	env: AuthConfig,
	database: Database,
	desktopOrigins: readonly string[] = []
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
		emailAndPassword: { enabled: true, minPasswordLength: 10 },
		plugins: [
			adminPlugin({
				ac,
				adminRoles: ["admin"],
				defaultRole: "subscriber",
				roles,
			}),
		],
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

export type Session = ReturnType<typeof createAuth>["$Infer"]["Session"];
