"use client";

import { useMemo } from "react";

import { useLocale } from "./i18n";
import { intlLocale } from "./locale";
import { useTimeZone } from "./session";

const DIRHAMS_PER_DINAR = 1000;
const MINUTES_PER_HOUR = 60;

type DateInput = string | Date | null | undefined;

/**
 * Natural durations: "ساعتان", "ساعة و30 دقيقة", "30 دقيقة"; "2 hours", "1 hr 30 min",
 * "30 min". Never "2 h 0 min".
 */
export function formatDuration(
	totalMinutes: number,
	locale: string,
	tag: string
): string {
	const hours = Math.floor(totalMinutes / MINUTES_PER_HOUR);
	const minutes = Math.round(totalMinutes % MINUTES_PER_HOUR);
	if (locale !== "ar") {
		const h = hours === 1 ? "1 hour" : `${hours} hours`;
		if (hours === 0) {
			return `${minutes} min`;
		}
		return minutes === 0 ? h : `${hours} hr ${minutes} min`;
	}
	// Arabic plural and dual forms come from Intl ("ساعة", "ساعتان", "3 ساعات").
	const unit = (value: number, kind: "hour" | "minute") =>
		new Intl.NumberFormat(tag, {
			style: "unit",
			unit: kind,
			unitDisplay: "long",
		}).format(value);
	if (hours === 0) {
		return unit(minutes, "minute");
	}
	return minutes === 0
		? unit(hours, "hour")
		: `${unit(hours, "hour")} و${unit(minutes, "minute")}`;
}

const toDate = (value: DateInput) => {
	if (!value) {
		return null;
	}
	return value instanceof Date ? value : new Date(value);
};

/**
 * Locale- and business-timezone-aware formatters. Money arrives as integer dirhams
 * (1 LYD = 1000 dirhams); times are shown on the business clock, not the device's.
 */
export function useFormat() {
	const { locale } = useLocale();
	const timeZone = useTimeZone();
	return useMemo(() => {
		const tag = intlLocale(locale);
		// Latin digits and a dot decimal in both languages: "500,000 د.ل." would read as half a million.
		const money = new Intl.NumberFormat("en-US", {
			maximumFractionDigits: 3,
			minimumFractionDigits: 0,
		});
		const currency = locale === "ar" ? "د.ل" : "LYD";
		const number = new Intl.NumberFormat(tag);
		const date = new Intl.DateTimeFormat(tag, {
			dateStyle: "medium",
			timeZone,
		});
		const time = new Intl.DateTimeFormat(tag, { timeStyle: "short", timeZone });
		const dateTime = new Intl.DateTimeFormat(tag, {
			dateStyle: "medium",
			timeStyle: "short",
			timeZone,
		});
		const dayKey = new Intl.DateTimeFormat("en-CA", {
			day: "2-digit",
			month: "2-digit",
			timeZone,
			year: "numeric",
		});
		const fmt = (formatter: Intl.DateTimeFormat) => (value: DateInput) => {
			const parsed = toDate(value);
			return parsed ? formatter.format(parsed) : "—";
		};
		return {
			date: fmt(date),
			dateTime: fmt(dateTime),
			/** YYYY-MM-DD of an instant on the business clock. */
			dayKey: (value: Date) => dayKey.format(value),
			duration: (totalMinutes: number) =>
				formatDuration(totalMinutes, locale, tag),
			money: (dirhams: number | null | undefined) =>
				`${money.format((dirhams ?? 0) / DIRHAMS_PER_DINAR)} ${currency}`,
			number: (value: number | null | undefined) => number.format(value ?? 0),
			time: fmt(time),
			timeZone,
		};
	}, [locale, timeZone]);
}

/** Dinars typed in a form (e.g. "12.5") → integer dirhams for the API. */
export const dinarsToDirhams = (value: string | number) =>
	Math.round(Number(value) * DIRHAMS_PER_DINAR);

export const dirhamsToDinars = (dirhams: number) => dirhams / DIRHAMS_PER_DINAR;
