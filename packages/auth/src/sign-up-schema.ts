/**
 * Sign-up input rules shared by the web form (client-side feedback) and the Better Auth
 * `before` hook (server-side gate). Zod only: safe to import in the browser bundle.
 */
import { z } from "zod";

export const MIN_PASSWORD_LENGTH = 10;
export const MAX_PASSWORD_LENGTH = 128;
const MAX_NAME_LENGTH = 120;
const MAX_EMAIL_LENGTH = 254;
const PHONE_SEPARATORS = /[\s-]/g;
const PHONE_DIGITS = /^\+?[0-9]{7,15}$/;

export const isValidPhone = (value: string) =>
	PHONE_DIGITS.test(value.trim().replaceAll(PHONE_SEPARATORS, ""));

export const signUpSchema = z.object({
	email: z
		.email("Invalid email address")
		.max(MAX_EMAIL_LENGTH, "Email is too long"),
	name: z
		.string()
		.trim()
		.min(2, "Name must be at least 2 characters")
		.max(MAX_NAME_LENGTH, "Name is too long"),
	password: z
		.string()
		.min(
			MIN_PASSWORD_LENGTH,
			`Password must be at least ${MIN_PASSWORD_LENGTH} characters`
		)
		.max(
			MAX_PASSWORD_LENGTH,
			`Password must be at most ${MAX_PASSWORD_LENGTH} characters`
		),
	phone: z
		.string()
		.refine(isValidPhone, "Enter a valid phone number, e.g. +218912345678"),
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

export type SignUpInput = z.infer<typeof signUpSchema>;
