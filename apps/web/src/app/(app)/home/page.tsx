"use client";

import { useQuery } from "@tanstack/react-query";
import {
	CalendarPlus,
	Clock,
	Coins,
	type LucideIcon,
	Printer,
	QrCode,
	TriangleAlert,
} from "lucide-react";
import Link from "next/link";

import {
	LinkButton,
	QueryView,
	Section,
	StatCard,
	StatusBadge,
} from "@/components/app/ui";
import { api, unwrap } from "@/lib/api";
import { useFormat } from "@/lib/format";
import { useLocalName, useText } from "@/lib/i18n";
import { enumLabel, enumText } from "@/lib/messages/common";
import { useAppSession } from "@/lib/session";

import { homeText } from "./text";

const LIVE_REFRESH_MS = 30_000;

/** Icons for known credit types; unknown (data-driven) types fall back to a coin. */
const CREDIT_ICONS: Record<string, LucideIcon> = {
	meeting_minutes: Clock,
	printing_pages: Printer,
};

export default function MemberHome() {
	const t = useText(homeText);
	const e = useText(enumText);
	const f = useFormat();
	const localName = useLocalName();
	const { me } = useAppSession();

	const subscriptions = useQuery({
		queryFn: () => unwrap(api.me.subscriptions.$get()),
		queryKey: ["me", "subscriptions"],
	});
	const attendance = useQuery({
		queryFn: () => unwrap(api.me.attendance.$get()),
		queryKey: ["me", "attendance"],
		refetchInterval: LIVE_REFRESH_MS,
	});
	const charges = useQuery({
		queryFn: () => unwrap(api.me.charges.$get()),
		queryKey: ["me", "charges"],
	});

	const standing = charges.data?.standing;
	const restricted =
		standing?.restrictions.bookings || standing?.restrictions.entry;

	return (
		<div>
			<div className="mb-6 flex flex-wrap items-end justify-between gap-4">
				<div className="space-y-1">
					<h1 className="font-heading font-semibold text-2xl sm:text-[1.75rem]">
						{t.greeting(me.name)}
					</h1>
					<p className="text-muted-foreground text-sm">{t.intro}</p>
				</div>
				<div className="flex flex-wrap gap-2">
					<LinkButton href="/bookings">
						<CalendarPlus aria-hidden />
						{t.book}
					</LinkButton>
					<LinkButton href="/qr" variant="outline">
						<QrCode aria-hidden />
						{t.showQr}
					</LinkButton>
				</div>
			</div>

			{standing && standing.outstandingDirham > 0 ? (
				<div
					className="mb-6 flex gap-3 rounded-xl border border-warning/30 bg-warning/10 p-4 text-sm"
					data-testid="standing-banner"
					role="status"
				>
					<TriangleAlert
						aria-hidden
						className="mt-0.5 size-4 shrink-0 text-warning"
					/>
					<div className="space-y-1">
						<p className="font-medium">
							{t.standingWarning(f.money(standing.outstandingDirham))}
						</p>
						{restricted ? <p>{t.standingBlocked}</p> : null}
						<Link
							className="inline-block font-medium text-brand-text underline-offset-4 hover:underline"
							href="/charges"
						>
							{t.viewCharges}
						</Link>
					</div>
				</div>
			) : null}

			<div className="grid gap-4 lg:grid-cols-2">
				<Section title={t.subscription}>
					<QueryView query={subscriptions}>
						{({ items }) => {
							const active = items.find((item) => item.status === "active");
							const current = active ?? items[0];
							if (!current) {
								return (
									<div className="space-y-3 text-sm">
										<p className="text-muted-foreground">{t.noSubscription}</p>
										<LinkButton
											href="/subscriptions"
											size="sm"
											variant="outline"
										>
											{t.viewPlans}
										</LinkButton>
									</div>
								);
							}
							return (
								<div
									className="space-y-4 text-sm"
									data-testid="current-subscription"
								>
									<div className="flex flex-wrap items-center gap-2">
										<span className="font-heading font-semibold text-lg">
											{localName(current.planSnapshot)}
										</span>
										<StatusBadge
											tone={current.status === "active" ? "success" : "warning"}
										>
											{enumLabel(e, "sub", current.status)}
										</StatusBadge>
									</div>
									<p className="text-muted-foreground">
										{t.endsOn(f.date(current.endsAt))}
									</p>
									{current.balances ? (
										<div className="grid gap-3 sm:grid-cols-2">
											{Object.entries(current.balances).map(
												([type, amount]) => (
													<StatCard
														icon={CREDIT_ICONS[type] ?? Coins}
														key={type}
														label={enumLabel(e, "credit", type)}
														value={f.number(amount)}
													/>
												)
											)}
										</div>
									) : null}
								</div>
							);
						}}
					</QueryView>
				</Section>

				<Section title={t.presence}>
					<QueryView query={attendance}>
						{(data) => (
							<div className="space-y-4 text-sm">
								<p
									className="flex items-center gap-2 rounded-lg bg-muted px-3 py-2.5"
									data-testid="presence"
								>
									<span
										aria-hidden
										className={
											data.visit
												? "size-2 shrink-0 rounded-full bg-success"
												: "size-2 shrink-0 rounded-full bg-muted-foreground/50"
										}
									/>
									{data.visit
										? t.inside(f.time(data.visit.checkedInAt))
										: t.outside}
								</p>
								<h3 className="font-medium text-muted-foreground text-xs">
									{t.todayBookings}
								</h3>
								{data.bookings.length === 0 ? (
									<p className="text-muted-foreground">{t.noBookings}</p>
								) : (
									<ul className="space-y-2">
										{data.bookings.map((booking) => (
											<li
												className="space-y-1 rounded-lg border p-3"
												key={booking.id}
											>
												<div className="flex flex-wrap items-center justify-between gap-2">
													<span className="font-medium">
														{booking.spaceCode}
													</span>
													<StatusBadge
														tone={
															booking.status === "checked_in"
																? "success"
																: "info"
														}
													>
														{enumLabel(e, "booking", booking.status)}
													</StatusBadge>
												</div>
												<p className="text-muted-foreground tabular-nums">
													{f.dateTime(booking.startsAt)} –{" "}
													{f.time(booking.endsAt)}
												</p>
												{booking.status === "checked_in" ? (
													<p>
														{t.timeLeft(f.duration(booking.secondsLeft / 60))}
													</p>
												) : null}
												{booking.overtime?.status === "running" ? (
													<p className="text-warning">
														{t.overtimeRunning(
															f.money(booking.overtime.estimatedAmountDirham)
														)}
													</p>
												) : null}
											</li>
										))}
									</ul>
								)}
							</div>
						)}
					</QueryView>
				</Section>
			</div>
		</div>
	);
}
