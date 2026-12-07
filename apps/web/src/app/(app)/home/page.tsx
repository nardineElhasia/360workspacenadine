"use client";

import { useQuery } from "@tanstack/react-query";
import { CalendarPlus, QrCode } from "lucide-react";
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
			<div className="mb-4 flex flex-wrap items-start justify-between gap-3">
				<div>
					<h1 className="font-semibold text-xl">{t.greeting(me.name)}</h1>
					<p className="text-muted-foreground text-sm">{t.intro}</p>
				</div>
				<div className="flex gap-2">
					<LinkButton href="/bookings" size="sm">
						<CalendarPlus aria-hidden />
						{t.book}
					</LinkButton>
					<LinkButton href="/qr" size="sm" variant="outline">
						<QrCode aria-hidden />
						{t.showQr}
					</LinkButton>
				</div>
			</div>

			{standing && standing.outstandingDirham > 0 ? (
				<div
					className="mb-4 border border-amber-500/40 bg-amber-500/10 p-3 text-sm"
					data-testid="standing-banner"
					role="status"
				>
					<p>{t.standingWarning(f.money(standing.outstandingDirham))}</p>
					{restricted ? <p className="mt-1">{t.standingBlocked}</p> : null}
					<Link className="mt-1 inline-block underline" href="/charges">
						{t.viewCharges}
					</Link>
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
									<div className="space-y-2 text-sm">
										<p>{t.noSubscription}</p>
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
									className="space-y-3 text-sm"
									data-testid="current-subscription"
								>
									<div className="flex flex-wrap items-center gap-2">
										<span className="font-medium">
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
										<div className="grid grid-cols-2 gap-2">
											{Object.entries(current.balances).map(
												([type, amount]) => (
													<StatCard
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
							<div className="space-y-3 text-sm">
								<p data-testid="presence">
									{data.visit
										? t.inside(f.time(data.visit.checkedInAt))
										: t.outside}
								</p>
								<h3 className="font-medium">{t.todayBookings}</h3>
								{data.bookings.length === 0 ? (
									<p className="text-muted-foreground">{t.noBookings}</p>
								) : (
									<ul className="space-y-2">
										{data.bookings.map((booking) => (
											<li className="border p-2" key={booking.id}>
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
												<p className="text-muted-foreground">
													{f.dateTime(booking.startsAt)} –{" "}
													{f.time(booking.endsAt)}
												</p>
												{booking.status === "checked_in" ? (
													<p>
														{t.timeLeft(f.duration(booking.secondsLeft / 60))}
													</p>
												) : null}
												{booking.overtime?.status === "running" ? (
													<p className="text-amber-700 dark:text-amber-300">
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
