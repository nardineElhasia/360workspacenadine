"use server";

import { cookies } from "next/headers";

const ONE_YEAR_SECONDS = 365 * 24 * 60 * 60;

/** Stores the interface language so the server renders the right `lang`/`dir` next time. */
export async function saveLocale(locale: string) {
	if (locale !== "ar" && locale !== "en") {
		return;
	}
	(await cookies()).set("locale", locale, {
		maxAge: ONE_YEAR_SECONDS,
		path: "/",
		sameSite: "lax",
	});
}
