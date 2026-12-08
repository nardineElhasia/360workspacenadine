/**
 * Shared input rules for people (members, staff, guests): Libyan mobile numbers, names and
 * e-mail. Pure functions plus Zod schemas; safe in the browser bundle and on the server.
 * The database repeats the phone rule as a check constraint.
 */
import { z } from "zod";

/**
 * Libyan mobile operator prefixes after +218 (Al-Madar 91/93, Libyana 92/94, LTT 95).
 * A new operator prefix is added here, in the migration check and nowhere else.
 */
export const LIBYAN_MOBILE_PREFIXES = ["91", "92", "93", "94", "95"] as const;

/** Canonical form stored everywhere: +218 then 9 digits, e.g. +218912345678. */
export const LIBYAN_PHONE = /^\+2189[1-5]\d{7}$/;

export const PHONE_EXAMPLE = "+218912345678";
export const PHONE_MESSAGE =
	"Enter a Libyan mobile number (091–095), e.g. 0912345678 or +218912345678";

const SEPARATORS = /[\s\-().‎‏‪-‮]/g;
const ARABIC_INDIC = /[٠-٩۰-۹]/g;
const LOCAL_MOBILE = /^09\d{8}$/;
const NATIONAL_MOBILE = /^9\d{8}$/;
const WITH_COUNTRY = /^2189\d{8}$/;
const ARABIC_ZERO = 0x06_60;
const PERSIAN_ZERO = 0x06_f0;

const latinDigits = (value: string) =>
	value.replaceAll(ARABIC_INDIC, (digit) => {
		const code = digit.charCodeAt(0);
		const zero = code >= PERSIAN_ZERO ? PERSIAN_ZERO : ARABIC_ZERO;
		return String(code - zero);
	});

/**
 * Turns what people type (0912345678, 912345678, 00218 91 234 5678, +218-91-2345678,
 * Arabic-Indic digits) into +2189XXXXXXXX; returns null when it is not a Libyan mobile.
 */
export function normalizeLibyanPhone(input: string): string | null {
	let digits = latinDigits(input.trim()).replaceAll(SEPARATORS, "");
	if (digits.startsWith("+")) {
		digits = digits.slice(1);
	} else if (digits.startsWith("00")) {
		digits = digits.slice(2);
	}
	if (LOCAL_MOBILE.test(digits)) {
		digits = `218${digits.slice(1)}`;
	} else if (NATIONAL_MOBILE.test(digits)) {
		digits = `218${digits}`;
	}
	if (!WITH_COUNTRY.test(digits)) {
		return null;
	}
	const phone = `+${digits}`;
	return LIBYAN_PHONE.test(phone) ? phone : null;
}

export const isLibyanPhone = (input: string) =>
	normalizeLibyanPhone(input) !== null;

/** Accepts the typed forms above and outputs the canonical number. */
export const libyanPhoneSchema = z
	.string()
	.max(40, PHONE_MESSAGE)
	.transform((value, context) => {
		const phone = normalizeLibyanPhone(value);
		if (!phone) {
			context.addIssue({ code: "custom", message: PHONE_MESSAGE });
			return z.NEVER;
		}
		return phone;
	});

const NAME_ALLOWED = /^[\p{L}\p{M}][\p{L}\p{M}\s.'’-]*$/u;
/** Letters that count toward the minimum; tatweel (ـ, a stretching mark) is not one. */
const LETTER = /(?!\u0640)\p{L}/gu;
const SPACES = /\s+/g;
export const MIN_NAME_LETTERS = 2;
export const MAX_NAME_LENGTH = 120;
export const NAME_MESSAGE =
	"Use letters only (Arabic or Latin), with spaces, dots, hyphens or apostrophes";

/** A person's name: letters in any script, at least two of them, no digits or symbols. */
export function isValidPersonName(input: string): boolean {
	const name = input.trim();
	return (
		name.length <= MAX_NAME_LENGTH &&
		NAME_ALLOWED.test(name) &&
		(name.match(LETTER)?.length ?? 0) >= MIN_NAME_LETTERS
	);
}

export const personNameSchema = z
	.string()
	.trim()
	.min(2, { abort: true, error: "Name must be at least 2 characters" })
	.max(MAX_NAME_LENGTH, { abort: true, error: "Name is too long" })
	.transform((value) => value.replaceAll(SPACES, " "))
	.refine(isValidPersonName, NAME_MESSAGE);

export const MAX_EMAIL_LENGTH = 254;

/** E-mail trimmed and lower-cased (Better Auth compares e-mails in lower case). */
export const emailSchema = z
	.string()
	.trim()
	.toLowerCase()
	.max(MAX_EMAIL_LENGTH, "Email is too long")
	.pipe(z.email("Invalid email address"));
