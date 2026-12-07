"use client";

import { useRouter } from "next/navigation";
import {
	createContext,
	type ReactNode,
	useCallback,
	useContext,
	useMemo,
	useState,
} from "react";

import { directionOf, type Locale } from "./locale";
import { saveLocale } from "./locale-action";

// biome-ignore lint/suspicious/noExplicitAny: messages may take any arguments.
type Message = string | ((...args: any[]) => string);

/**
 * A dictionary per screen area: English defines the keys, Arabic must provide every one
 * with the same argument shape (checked by TypeScript).
 */
export const defineText = <T extends Record<string, Message>>(text: {
	ar: { [K in keyof T]: T[K] };
	en: T;
}) => text;

interface LocaleState {
	locale: Locale;
	setLocale: (next: Locale) => void;
}

const LocaleContext = createContext<LocaleState | null>(null);

export function I18nProvider({
	children,
	initialLocale,
}: {
	children: ReactNode;
	initialLocale: Locale;
}) {
	const router = useRouter();
	const [locale, setState] = useState<Locale>(initialLocale);
	const setLocale = useCallback(
		(next: Locale) => {
			setState(next);
			document.documentElement.lang = next;
			document.documentElement.dir = directionOf(next);
			saveLocale(next)
				.then(() => router.refresh())
				.catch(() => undefined);
		},
		[router]
	);
	const value = useMemo(() => ({ locale, setLocale }), [locale, setLocale]);
	return (
		<LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>
	);
}

export function useLocale(): LocaleState {
	const state = useContext(LocaleContext);
	if (!state) {
		throw new Error("useLocale must be used inside I18nProvider");
	}
	return state;
}

/** Returns the current locale's half of a {@link defineText} dictionary. */
export function useText<T>(text: { ar: T; en: T }): T {
	return text[useLocale().locale];
}

/** Picks the Arabic or English name of a record (`nameAr` / `nameEn`). */
export function useLocalName() {
	const { locale } = useLocale();
	return useCallback(
		(
			row: { nameAr?: string | null; nameEn?: string | null } | null | undefined
		) =>
			(locale === "ar" ? row?.nameAr : row?.nameEn) ??
			row?.nameEn ??
			row?.nameAr ??
			"",
		[locale]
	);
}
