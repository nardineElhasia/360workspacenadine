import type { Metadata } from "next";
import {
	Alexandria,
	IBM_Plex_Sans,
	IBM_Plex_Sans_Arabic,
} from "next/font/google";
import { cookies } from "next/headers";

import "../index.css";
import Providers from "@/components/providers";
import {
	DEFAULT_LOCALE,
	directionOf,
	isLocale,
	LOCALE_COOKIE,
} from "@/lib/locale";

// Tanmia 360 typography (docs/design/BRAND-GUIDELINES.md): Alexandria is the official
// brand face (headings, figures); IBM Plex Sans + Plex Sans Arabic carry body and UI text.
const alexandria = Alexandria({
	display: "swap",
	subsets: ["arabic", "latin"],
	variable: "--font-alexandria",
	weight: "variable",
});

const plexSans = IBM_Plex_Sans({
	display: "swap",
	subsets: ["latin"],
	variable: "--font-plex-sans",
	weight: ["400", "500", "600", "700"],
});

const plexArabic = IBM_Plex_Sans_Arabic({
	display: "swap",
	subsets: ["arabic"],
	variable: "--font-plex-arabic",
	weight: ["400", "500", "600", "700"],
});

export const metadata: Metadata = {
	description: "360 Space coworking management · Tanmia 360",
	title: "360 Space",
};

export default async function RootLayout({
	children,
}: Readonly<{
	children: React.ReactNode;
}>) {
	const stored = (await cookies()).get(LOCALE_COOKIE)?.value;
	const locale = isLocale(stored) ? stored : DEFAULT_LOCALE;
	return (
		<html dir={directionOf(locale)} lang={locale} suppressHydrationWarning>
			<body
				className={`${alexandria.variable} ${plexSans.variable} ${plexArabic.variable} antialiased`}
			>
				<Providers locale={locale}>{children}</Providers>
			</body>
		</html>
	);
}
