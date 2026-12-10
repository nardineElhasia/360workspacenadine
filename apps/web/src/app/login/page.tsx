"use client";

import { CalendarCheck, QrCode, WalletCards } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

import { LanguageToggle, ThemeMenu } from "@/components/app/app-shell";
import { ProductLockup, TanmiaMark } from "@/components/app/brand";
import SignInForm from "@/components/sign-in-form";
import SignUpForm from "@/components/sign-up-form";
import { authClient } from "@/lib/auth-client";
import { useText } from "@/lib/i18n";
import { authText } from "@/lib/messages/auth";
import { commonText } from "@/lib/messages/common";

export default function LoginPage() {
	const t = useText(commonText);
	const router = useRouter();
	const { data: session } = authClient.useSession();
	const [showSignIn, setShowSignIn] = useState(true);
	const switchToSignUp = useCallback(() => setShowSignIn(false), []);
	const switchToSignIn = useCallback(() => setShowSignIn(true), []);

	// Already signed in (e.g. back button): go to the role's landing page.
	const signedIn = Boolean(session?.user);
	useEffect(() => {
		if (signedIn && showSignIn) {
			router.replace("/home");
		}
	}, [router, showSignIn, signedIn]);

	return (
		<div className="grid min-h-svh lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
			<BrandPanel />
			<div className="flex min-w-0 flex-col">
				<header className="flex h-16 items-center gap-2 px-4 sm:px-6">
					<ProductLockup className="lg:invisible" name={t.appName} priority />
					<div className="ms-auto flex items-center gap-1">
						<LanguageToggle />
						<ThemeMenu />
					</div>
				</header>
				<main className="flex flex-1 items-center justify-center px-4 py-10 sm:px-6">
					<div className="w-full max-w-sm">
						{showSignIn ? (
							<SignInForm onSwitchToSignUp={switchToSignUp} />
						) : (
							<SignUpForm onSwitchToSignIn={switchToSignIn} />
						)}
					</div>
				</main>
			</div>
		</div>
	);
}

const FEATURES = [
	{ icon: CalendarCheck, key: "brandFeatureBookings" },
	{ icon: WalletCards, key: "brandFeaturePlans" },
	{ icon: QrCode, key: "brandFeatureAttendance" },
] as const;

/** Desktop-only brand panel: official Tanmia 360 mark, product promise, key features. */
function BrandPanel() {
	const t = useText(authText);
	const common = useText(commonText);
	return (
		<aside className="relative hidden flex-col justify-between overflow-hidden border-e bg-muted/60 p-10 lg:flex xl:p-14">
			<span
				aria-hidden
				className="absolute inset-y-0 start-0 w-1 bg-tanmia-red"
			/>
			<TanmiaMark height={88} />
			<div className="max-w-md space-y-6">
				<div className="space-y-3">
					<p className="font-medium text-brand-text text-sm">
						{common.appName}
					</p>
					<h2 className="text-balance font-heading font-semibold text-3xl leading-tight">
						{t.brandTitle}
					</h2>
					<p className="text-base text-muted-foreground leading-relaxed">
						{t.brandBody}
					</p>
				</div>
				<ul className="space-y-3">
					{FEATURES.map(({ icon: Icon, key }) => (
						<li className="flex items-center gap-3 text-sm" key={key}>
							<span className="flex size-8 shrink-0 items-center justify-center rounded-lg border bg-background text-brand-text">
								<Icon aria-hidden className="size-4" />
							</span>
							{t[key]}
						</li>
					))}
				</ul>
			</div>
			<p className="text-muted-foreground text-xs">tanmia360.org</p>
		</aside>
	);
}
