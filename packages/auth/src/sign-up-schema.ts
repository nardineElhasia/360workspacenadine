/**
 * Sign-up input rules shared by the web form (client-side feedback) and the Better Auth
 * `before` hook (server-side gate). Zod only: safe to import in the browser bundle.
 */
import { z } from "zod";

import { emailSchema, libyanPhoneSchema, personNameSchema } from "./validation";

export const MIN_PASSWORD_LENGTH = 10;
export const MAX_PASSWORD_LENGTH = 128;
const WHITESPACE_ONLY = /^\s*$/;

export const signUpSchema = z.object({
	email: emailSchema,
	name: personNameSchema,
	password: z
		.string()
		.min(MIN_PASSWORD_LENGTH, {
			abort: true,
			error: `Password must be at least ${MIN_PASSWORD_LENGTH} characters`,
		})
		.max(
			MAX_PASSWORD_LENGTH,
			`Password must be at most ${MAX_PASSWORD_LENGTH} characters`
		)
		.refine(
			(value) => !WHITESPACE_ONLY.test(value),
			"Password cannot be only spaces"
		),
	phone: libyanPhoneSchema,
});

/**
 * Server body of `POST /sign-up/email`: the form fields plus the optional fields Better Auth
 * accepts. Unknown keys are left to Better Auth, which refuses non-input fields such as
 * `role` or `approvalStatus` (FIELD_NOT_ALLOWED).
 */
export const signUpBodySchema = signUpSchema.extend({
	callbackURL: z.string().max(2048).optional(),
	image: z.url().max(2048).optional(),
	locale: z.enum(["ar", "en"]).optional(),
	rememberMe: z.boolean().optional(),
});

export type SignUpInput = z.input<typeof signUpSchema>;
