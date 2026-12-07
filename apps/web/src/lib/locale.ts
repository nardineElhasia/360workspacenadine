/** Locale helpers shared by server components (root layout) and client code. */
export type Locale = "ar" | "en";
export const LOCALES: readonly Locale[] = ["ar", "en"];
export const DEFAULT_LOCALE: Locale = "ar";
export const LOCALE_COOKIE = "locale";

export const isLocale = (value: unknown): value is Locale =>
	value === "ar" || value === "en";

export const directionOf = (locale: Locale) =>
	locale === "ar" ? "rtl" : "ltr";

/** Intl tag: Arabic (Libya) with Latin digits, as used for prices and times locally. */
export const intlLocale = (locale: Locale) =>
	locale === "ar" ? "ar-LY-u-nu-latn" : "en-GB";
