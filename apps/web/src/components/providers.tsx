"use client";

import { Toaster } from "@360workspacenadine/ui/components/sonner";
import { QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";

import { I18nProvider } from "@/lib/i18n";
import type { Locale } from "@/lib/locale";
import { makeQueryClient } from "@/lib/query";

import { ThemeProvider } from "./theme-provider";

export default function Providers({
	children,
	locale,
}: {
	children: React.ReactNode;
	locale: Locale;
}) {
	const [queryClient] = useState(makeQueryClient);
	return (
		<ThemeProvider
			attribute="class"
			defaultTheme="system"
			disableTransitionOnChange
			enableSystem
		>
			<QueryClientProvider client={queryClient}>
				<I18nProvider initialLocale={locale}>
					{children}
					<Toaster
						position={locale === "ar" ? "top-left" : "top-right"}
						richColors
					/>
				</I18nProvider>
			</QueryClientProvider>
		</ThemeProvider>
	);
}
