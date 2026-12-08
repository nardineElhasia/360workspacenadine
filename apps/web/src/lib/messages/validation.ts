import { defineText } from "../i18n";

/**
 * Field rule messages, keyed by the server's English message
 * (packages/auth/src/validation.ts and sign-up-schema.ts) so a server error can be shown
 * in the interface language.
 */
export const validationText = defineText({
	ar: {
		"Email is too long": "البريد الإلكتروني طويل جدًا",
		"Enter a Libyan mobile number (091–095), e.g. 0912345678 or +218912345678":
			"أدخل رقم هاتف محمول ليبي (091–095)، مثل 0912345678 أو ‎+218912345678",
		"Invalid email address": "البريد الإلكتروني غير صحيح",
		"Name is too long": "الاسم طويل جدًا",
		"Name must be at least 2 characters": "يجب ألا يقل الاسم عن حرفين",
		"Password cannot be only spaces":
			"لا يمكن أن تتكوّن كلمة المرور من مسافات فقط",
		"Password must be at least 10 characters":
			"يجب ألا تقل كلمة المرور عن 10 أحرف",
		"Password must be at most 128 characters":
			"يجب ألا تزيد كلمة المرور عن 128 حرفًا",
		phoneHint: "رقم محمول ليبي: 09XXXXXXXX أو ‎+2189XXXXXXXX",
		"Use letters only (Arabic or Latin), with spaces, dots, hyphens or apostrophes":
			"استخدم الحروف فقط (عربية أو لاتينية)، مع المسافات أو النقاط أو الشرطات أو الفواصل العليا",
	},
	en: {
		"Email is too long": "Email is too long",
		"Enter a Libyan mobile number (091–095), e.g. 0912345678 or +218912345678":
			"Enter a Libyan mobile number (091–095), e.g. 0912345678 or +218912345678",
		"Invalid email address": "Invalid email address",
		"Name is too long": "Name is too long",
		"Name must be at least 2 characters": "Name must be at least 2 characters",
		"Password cannot be only spaces": "Password cannot be only spaces",
		"Password must be at least 10 characters":
			"Password must be at least 10 characters",
		"Password must be at most 128 characters":
			"Password must be at most 128 characters",
		phoneHint: "Libyan mobile: 09XXXXXXXX or +2189XXXXXXXX",
		"Use letters only (Arabic or Latin), with spaces, dots, hyphens or apostrophes":
			"Use letters only (Arabic or Latin), with spaces, dots, hyphens or apostrophes",
	},
});

/**
 * Puts every known rule message inside `message` (one, or several joined by the server)
 * into the interface language; unknown text is kept.
 */
export const translateRules = (
	text: Record<string, unknown>,
	message: string
): string => {
	let result = message;
	for (const [key, value] of Object.entries(text)) {
		if (typeof value === "string" && key.includes(" ")) {
			result = result.replaceAll(key, value);
		}
	}
	return result;
};
