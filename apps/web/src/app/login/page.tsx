"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

import { LanguageToggle, ThemeMenu } from "@/components/app/app-shell";
import SignInForm from "@/components/sign-in-form";
import SignUpForm from "@/components/sign-up-form";
import { authClient } from "@/lib/auth-client";
import { useText } from "@/lib/i18n";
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
		<div className="min-h-svh">
			<header className="flex items-center gap-2 border-b px-3 py-2">
				<span className="font-semibold">{t.appName}</span>
				<div className="ms-auto flex items-center gap-2">
					<LanguageToggle />
					<ThemeMenu />
				</div>
			</header>
			{showSignIn ? (
				<SignInForm onSwitchToSignUp={switchToSignUp} />
			) : (
				<SignUpForm onSwitchToSignIn={switchToSignIn} />
			)}
		</div>
	);
}
