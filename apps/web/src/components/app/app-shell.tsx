"use client";

import { Button } from "@360workspacenadine/ui/components/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuGroup,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@360workspacenadine/ui/components/dropdown-menu";
import {
	Sheet,
	SheetContent,
	SheetHeader,
	SheetTitle,
	SheetTrigger,
} from "@360workspacenadine/ui/components/sheet";
import { cn } from "@360workspacenadine/ui/lib/utils";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
	Bell,
	Languages,
	Menu,
	Monitor,
	Moon,
	Sun,
	WifiOff,
} from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import { type ReactNode, useCallback, useState } from "react";

import { api, unwrap } from "@/lib/api";
import { authClient } from "@/lib/auth-client";
import { useLocale, useText } from "@/lib/i18n";
import { commonText, enumLabel, enumText } from "@/lib/messages/common";
import { type AppSession, useAppSession } from "@/lib/session";
import { useOnline } from "@/lib/use-online";

import { NAV_ITEMS, navItemFor } from "./nav";
import { OfflineNotice } from "./ui";

const AREA_LABEL = {
	admin: "areaAdmin",
	member: "areaMember",
	reception: "areaReception",
} as const;

function NavLinks({
	onNavigate,
	session,
}: {
	onNavigate?: () => void;
	session: AppSession;
}) {
	const t = useText(commonText);
	const pathname = usePathname();
	const active = navItemFor(pathname);
	const visible = NAV_ITEMS.filter((item) => item.allow(session));
	const areas = (["reception", "admin", "member"] as const).filter((area) =>
		visible.some((item) => item.area === area)
	);
	return (
		<nav aria-label={t.menu} className="space-y-4 p-3">
			{areas.map((area) => (
				<div key={area}>
					<p className="mb-1 px-2 font-medium text-muted-foreground text-xs uppercase">
						{t[AREA_LABEL[area]]}
					</p>
					<ul className="space-y-0.5">
						{visible
							.filter((item) => item.area === area)
							.map((item) => {
								const Icon = item.icon;
								const current = active?.href === item.href;
								return (
									<li key={item.href}>
										<Link
											aria-current={current ? "page" : undefined}
											className={cn(
												"flex items-center gap-2 px-2 py-1.5 text-sm hover:bg-muted",
												current && "bg-muted font-medium"
											)}
											href={item.href as Route}
											onClick={onNavigate}
										>
											<Icon aria-hidden className="size-4 shrink-0" />
											<span>{t[item.label]}</span>
										</Link>
									</li>
								);
							})}
					</ul>
				</div>
			))}
		</nav>
	);
}

function NotificationBell() {
	const t = useText(commonText);
	const unread = useQuery({
		queryFn: () =>
			unwrap(api.me.notifications.$get({ query: { unread: "true" } })),
		queryKey: ["me", "notifications", "unread"],
		refetchInterval: 60_000,
	});
	const count = unread.data?.items.length ?? 0;
	return (
		<Link
			aria-label={`${t.navNotifications}${count ? ` (${count})` : ""}`}
			className="relative inline-flex size-8 items-center justify-center border hover:bg-muted"
			href="/notifications"
		>
			<Bell aria-hidden className="size-4" />
			{count ? (
				<span
					className="absolute -end-1 -top-1 min-w-4 bg-destructive px-1 text-center text-[10px] text-white"
					data-testid="unread-count"
				>
					{count > 99 ? "99+" : String(count)}
				</span>
			) : null}
		</Link>
	);
}

export function LanguageToggle() {
	const t = useText(commonText);
	const { locale, setLocale } = useLocale();
	const toggle = useCallback(
		() => setLocale(locale === "ar" ? "en" : "ar"),
		[locale, setLocale]
	);
	return (
		<Button
			aria-label={t.language}
			data-testid="language-toggle"
			onClick={toggle}
			size="sm"
			variant="outline"
		>
			<Languages aria-hidden />
			<span className="hidden sm:inline">{t.language}</span>
		</Button>
	);
}

export function ThemeMenu() {
	const t = useText(commonText);
	const { setTheme } = useTheme();
	return (
		<DropdownMenu>
			<DropdownMenuTrigger
				aria-label={t.theme}
				render={<Button size="icon" variant="outline" />}
			>
				<Sun aria-hidden className="dark:hidden" />
				<Moon aria-hidden className="hidden dark:block" />
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end">
				<DropdownMenuItem onClick={() => setTheme("light")}>
					<Sun aria-hidden />
					{t.lightMode}
				</DropdownMenuItem>
				<DropdownMenuItem onClick={() => setTheme("dark")}>
					<Moon aria-hidden />
					{t.darkMode}
				</DropdownMenuItem>
				<DropdownMenuItem onClick={() => setTheme("system")}>
					<Monitor aria-hidden />
					{t.systemTheme}
				</DropdownMenuItem>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

export function useSignOut() {
	const router = useRouter();
	const client = useQueryClient();
	return useCallback(async () => {
		await authClient.signOut().catch(() => undefined);
		client.clear();
		router.replace("/login");
	}, [client, router]);
}

function AccountMenu({ session }: { session: AppSession }) {
	const t = useText(commonText);
	const e = useText(enumText);
	const signOut = useSignOut();
	return (
		<DropdownMenu>
			<DropdownMenuTrigger
				data-testid="account-menu"
				render={
					<Button
						className="max-w-24 sm:max-w-40"
						size="sm"
						variant="outline"
					/>
				}
			>
				<span className="truncate">{session.me.name}</span>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end" className="bg-card">
				<DropdownMenuGroup>
					<DropdownMenuLabel>
						<span className="block truncate">{session.me.email}</span>
						<span className="text-muted-foreground">
							{enumLabel(e, "role", session.role)}
						</span>
					</DropdownMenuLabel>
					<DropdownMenuSeparator />
					<DropdownMenuItem render={<Link href="/profile" />}>
						{t.navProfile}
					</DropdownMenuItem>
					<DropdownMenuItem onClick={signOut} variant="destructive">
						{t.signOut}
					</DropdownMenuItem>
				</DropdownMenuGroup>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

export function AppShell({ children }: { children: ReactNode }) {
	const t = useText(commonText);
	const session = useAppSession();
	const { locale } = useLocale();
	const online = useOnline();
	const [menuOpen, setMenuOpen] = useState(false);
	const closeMenu = useCallback(() => setMenuOpen(false), []);
	return (
		<div className="min-h-svh md:grid md:grid-cols-[15rem_1fr]">
			<aside className="sticky top-0 hidden h-svh overflow-y-auto border-e md:block">
				<div className="border-b px-4 py-3 font-semibold">{t.appName}</div>
				<NavLinks session={session} />
			</aside>
			<div className="min-w-0">
				<header className="sticky top-0 z-30 flex items-center gap-2 border-b bg-background/95 px-3 py-2 backdrop-blur">
					<Sheet onOpenChange={setMenuOpen} open={menuOpen}>
						<SheetTrigger
							aria-label={t.menu}
							className="md:hidden"
							render={<Button size="icon" variant="outline" />}
						>
							<Menu aria-hidden />
						</SheetTrigger>
						<SheetContent
							className="overflow-y-auto"
							side={locale === "ar" ? "right" : "left"}
						>
							<SheetHeader>
								<SheetTitle>{t.appName}</SheetTitle>
							</SheetHeader>
							<NavLinks onNavigate={closeMenu} session={session} />
						</SheetContent>
					</Sheet>
					<span className="truncate font-semibold md:hidden">{t.appName}</span>
					<div className="ms-auto flex min-w-0 items-center gap-1 sm:gap-2">
						{online ? null : (
							<span
								className="flex items-center gap-1 text-amber-600 text-xs"
								data-testid="offline-indicator"
							>
								<WifiOff aria-hidden className="size-4" />
								<span className="hidden sm:inline">{t.offlineShort}</span>
							</span>
						)}
						<NotificationBell />
						<LanguageToggle />
						<ThemeMenu />
						<AccountMenu session={session} />
					</div>
				</header>
				<main className="mx-auto w-full max-w-6xl p-3 sm:p-5">
					{online ? null : (
						<div className="mb-3">
							<OfflineNotice />
						</div>
					)}
					{children}
				</main>
			</div>
		</div>
	);
}
