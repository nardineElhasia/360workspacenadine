"use client";

import { Button } from "@360workspacenadine/ui/components/button";
import { Clock, Lock, ShieldX } from "lucide-react";
import type { Route } from "next";
import { usePathname, useRouter } from "next/navigation";
import { type ReactNode, useEffect, useMemo } from "react";

import { ApiError } from "@/lib/api";
import { useText } from "@/lib/i18n";
import { commonText } from "@/lib/messages/common";
import {
	buildSession,
	SessionProvider,
	usePermissionsQuery,
	useProfileQuery,
} from "@/lib/session";

import { AppShell, LanguageToggle, ThemeMenu, useSignOut } from "./app-shell";
import { homeOf, navItemFor } from "./nav";
import { ErrorNotice, LoadingBlock } from "./ui";

function CenteredCard({ children }: { children: ReactNode }) {
	return (
		<div className="flex min-h-svh flex-col">
			<div className="flex justify-end gap-2 p-3">
				<LanguageToggle />
				<ThemeMenu />
			</div>
			<div className="mx-auto mt-10 w-full max-w-md space-y-4 p-6 text-center">
				{children}
			</div>
		</div>
	);
}

function AccountStatus({
	status,
}: {
	status: "pending" | "rejected" | "banned";
}) {
	const t = useText(commonText);
	const signOut = useSignOut();
	const content = {
		banned: { body: t.bannedBody, Icon: Lock, title: t.bannedTitle },
		pending: { body: t.pendingBody, Icon: Clock, title: t.pendingTitle },
		rejected: { body: t.rejectedBody, Icon: ShieldX, title: t.rejectedTitle },
	}[status];
	const { Icon } = content;
	return (
		<CenteredCard>
			<Icon aria-hidden className="mx-auto size-10 text-muted-foreground" />
			<h1 className="font-semibold text-xl">{content.title}</h1>
			<p data-account-status={status} role="status">
				{content.body}
			</p>
			<Button onClick={signOut} variant="outline">
				{t.signOut}
			</Button>
		</CenteredCard>
	);
}

/**
 * Loads the session and role, sends signed-out visitors to /login, shows the approval
 * state to pending/rejected/banned accounts, and refuses pages the role cannot use.
 * The server enforces the same rules; this only keeps the interface honest.
 */
export function AppGate({ children }: { children: ReactNode }) {
	const t = useText(commonText);
	const router = useRouter();
	const pathname = usePathname();
	const permissions = usePermissionsQuery();
	const approved =
		permissions.data?.approvalStatus === "approved" && !permissions.data.banned;
	const profile = useProfileQuery(approved);
	const unauthenticated =
		permissions.error instanceof ApiError && permissions.error.status === 401;

	useEffect(() => {
		if (unauthenticated) {
			router.replace("/login");
		}
	}, [router, unauthenticated]);

	const session = useMemo(
		() =>
			profile.data && permissions.data
				? buildSession(profile.data, permissions.data)
				: null,
		[profile.data, permissions.data]
	);

	const isHome = pathname === "/home";
	const landing = session ? homeOf(session) : null;
	useEffect(() => {
		if (isHome && landing && landing !== "/home") {
			router.replace(landing as Route);
		}
	}, [isHome, landing, router]);

	if (permissions.isError && !unauthenticated) {
		return (
			<CenteredCard>
				<ErrorNotice
					error={permissions.error}
					onRetry={() => permissions.refetch()}
				/>
			</CenteredCard>
		);
	}
	if (permissions.data && !approved) {
		const status = permissions.data.banned
			? "banned"
			: (permissions.data.approvalStatus as "pending" | "rejected");
		return <AccountStatus status={status} />;
	}
	if (profile.isError) {
		return (
			<CenteredCard>
				<ErrorNotice error={profile.error} onRetry={() => profile.refetch()} />
			</CenteredCard>
		);
	}
	if (!session) {
		return (
			<div className="mx-auto mt-10 max-w-md p-6">
				<LoadingBlock rows={4} />
			</div>
		);
	}

	const item = navItemFor(pathname);
	const allowed = !item || item.allow(session);
	return (
		<SessionProvider session={session}>
			<AppShell>
				{allowed ? (
					children
				) : (
					<div
						className="mx-auto mt-10 max-w-lg space-y-2 text-center"
						data-state="forbidden"
					>
						<ShieldX
							aria-hidden
							className="mx-auto size-8 text-muted-foreground"
						/>
						<h1 className="font-semibold text-lg">{t.unauthorizedTitle}</h1>
						<p className="text-muted-foreground text-sm">
							{t.unauthorizedBody}
						</p>
					</div>
				)}
			</AppShell>
		</SessionProvider>
	);
}
