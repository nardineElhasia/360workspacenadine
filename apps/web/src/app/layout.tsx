import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { cookies } from "next/headers";

import "../index.css";
import Providers from "@/components/providers";
import {
	DEFAULT_LOCALE,
	directionOf,
	isLocale,
	LOCALE_COOKIE,
} from "@/lib/locale";

const geistSans = Geist({
	subsets: ["latin"],
	variable: "--font-geist-sans",
});

const geistMono = Geist_Mono({
	subsets: ["latin"],
	variable: "--font-geist-mono",
});

export const metadata: Metadata = {
	description: "360 Space coworking management",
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
				className={`${geistSans.variable} ${geistMono.variable} antialiased`}
			>
				<Providers locale={locale}>{children}</Providers>
			</body>
		</html>
	);
}
