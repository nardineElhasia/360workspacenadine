"use client";

import { Button } from "@360workspacenadine/ui/components/button";
import {
	Card,
	CardContent,
	CardHeader,
	CardTitle,
} from "@360workspacenadine/ui/components/card";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Info } from "lucide-react";
import { useState } from "react";

import {
	PageHeader,
	QueryView,
	Section,
	StatCard,
	StatusBadge,
} from "@/components/app/ui";
import { api, unwrap } from "@/lib/api";
import { useFormat } from "@/lib/format";
import { useLocalName, useText } from "@/lib/i18n";
import { commonText, enumLabel, enumText } from "@/lib/messages/common";

import { subscriptionsText } from "./text";

const STATUS_TONE = {
	active: "success",
	cancelled: "neutral",
	expired: "neutral",
	pending_payment: "warning",
	suspended: "danger",
} as const;

const LEDGER_PAGE = 20;

export default function MySubscriptionsPage() {
	const t = useText(subscriptionsText);
	const e = useText(enumText);
	const f = useFormat();
	const localName = useLocalName();
	const mine = useQuery({
		queryFn: () => unwrap(api.me.subscriptions.$get()),
		queryKey: ["me", "subscriptions"],
	});
	const plans = useQuery({
		queryFn: () => unwrap(api.plans.$get({ query: {} })),
		queryKey: ["plans"],
	});
	const activeCode = mine.data?.items.find((item) => item.status === "active")
		?.planSnapshot.code;

	return (
		<div>
			<PageHeader description={t.description} title={t.title} />
			<Section title={t.mine}>
				<QueryView
					empty={t.none}
					isEmpty={(data) => data.items.length === 0}
					query={mine}
				>
					{({ items }) => (
						<ul className="space-y-3">
							{items.map((sub) => {
								const credited = sub.planSnapshot.credits;
								return (
									<li
										className="space-y-2 border p-3 text-sm"
										data-subscription={sub.status}
										key={sub.id}
									>
										<div className="flex flex-wrap items-center justify-between gap-2">
											<span className="font-medium">
												{localName(sub.planSnapshot)}
											</span>
											<StatusBadge tone={STATUS_TONE[sub.status]}>
												{enumLabel(e, "sub", sub.status)}
											</StatusBadge>
										</div>
										<p className="text-muted-foreground">
											{t.period(f.date(sub.startsAt), f.date(sub.endsAt))} ·{" "}
											{t.price}: {f.money(sub.priceDirham)}
										</p>
										{sub.renewedFromId ? (
											<p className="text-muted-foreground text-xs">
												{t.renewedFrom}
											</p>
										) : null}
										{credited.length === 0 ? (
											<p className="text-muted-foreground">{t.noCredits}</p>
										) : (
											<div className="grid grid-cols-2 gap-2">
												{credited.map((credit) => (
													<StatCard
														hint={
															credit.renewal === "monthly"
																? t.monthlyRenewal
																: undefined
														}
														key={credit.creditType}
														label={enumLabel(e, "credit", credit.creditType)}
														value={`${f.number(sub.balances?.[credit.creditType] ?? 0)} / ${f.number(credit.amount)}`}
													/>
												))}
											</div>
										)}
										<Ledger subscriptionId={sub.id} />
									</li>
								);
							})}
						</ul>
					)}
				</QueryView>
			</Section>

			<Section title={t.plans}>
				<p className="mb-3 flex items-start gap-2 text-muted-foreground text-sm">
					<Info aria-hidden className="mt-0.5 size-4 shrink-0" />
					{t.plansNote}
				</p>
				<QueryView
					empty={t.noPlans}
					isEmpty={(data) => data.items.length === 0}
					query={plans}
				>
					{({ items }) => (
						<div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
							{items.map((plan) => (
								<Card data-plan={plan.code} key={plan.id}>
									<CardHeader>
										<CardTitle className="flex flex-wrap items-center justify-between gap-2">
											{localName(plan)}
											{plan.code === activeCode ? (
												<StatusBadge tone="success">{t.current}</StatusBadge>
											) : null}
										</CardTitle>
									</CardHeader>
									<CardContent className="space-y-1 text-sm">
										<p className="font-semibold text-lg">
											{f.money(plan.priceDirham)}{" "}
											<span className="font-normal text-muted-foreground text-xs">
												{plan.billingUnit === "day"
													? t.perUnit_day
													: t.perUnit_month}
											</span>
										</p>
										<p>{t.duration(plan.durationDays)}</p>
										{plan.internetMbps ? (
											<p>{t.internet(plan.internetMbps)}</p>
										) : null}
										{plan.maxActiveBookings ? (
											<p>{t.maxBookings(plan.maxActiveBookings)}</p>
										) : null}
										{plan.maxAdvanceDays ? (
											<p>{t.advanceDays(plan.maxAdvanceDays)}</p>
										) : null}
										{plan.credits.map((credit) => (
											<p key={credit.creditType}>
												{t.credit(
													f.number(credit.amount),
													enumLabel(e, "credit", credit.creditType)
												)}
											</p>
										))}
										{localName({
											nameAr: plan.descriptionAr,
											nameEn: plan.descriptionEn,
										}) ? (
											<p className="text-muted-foreground">
												{localName({
													nameAr: plan.descriptionAr,
													nameEn: plan.descriptionEn,
												})}
											</p>
										) : null}
									</CardContent>
								</Card>
							))}
						</div>
					)}
				</QueryView>
			</Section>
		</div>
	);
}

function Ledger({ subscriptionId }: { subscriptionId: string }) {
	const t = useText(subscriptionsText);
	const c = useText(commonText);
	const e = useText(enumText);
	const f = useFormat();
	const [open, setOpen] = useState(false);
	const ledger = useInfiniteQuery({
		enabled: open,
		getNextPageParam: (page: { nextBefore: number | null }) =>
			page.nextBefore ?? undefined,
		initialPageParam: 0,
		queryFn: ({ pageParam }) => {
			// Query parameters are validated by the server (not part of the inferred route type).
			const args = {
				param: { id: subscriptionId },
				query: {
					before: pageParam ? String(pageParam) : undefined,
					limit: String(LEDGER_PAGE),
				},
			};
			return unwrap(api.me.subscriptions[":id"].ledger.$get(args));
		},
		queryKey: ["me", "subscriptions", subscriptionId, "ledger"],
	});
	const items = ledger.data?.pages.flatMap((page) => page.items);
	return (
		<div>
			<Button
				onClick={() => setOpen((value) => !value)}
				size="sm"
				variant="ghost"
			>
				{open ? t.hideLedger : t.showLedger}
			</Button>
			{open ? (
				<div className="mt-2">
					<QueryView
						empty={t.ledgerEmpty}
						isEmpty={(data) => data.length === 0}
						query={{ ...ledger, data: items }}
					>
						{(data) => (
							<ul className="space-y-1 text-xs">
								{data.map((entry) => (
									<li
										className="flex flex-wrap justify-between gap-2 border-b py-1"
										key={entry.id}
									>
										<span>
											{f.dateTime(entry.createdAt)} ·{" "}
											{enumLabel(e, "credit", entry.creditType)} ·{" "}
											{((t as Partial<Record<string, unknown>>)[
												`reason_${entry.reason}`
											] as string | undefined) ?? entry.reason}
											{entry.note ? ` — ${entry.note}` : ""}
											{entry.expiresAt
												? ` · ${t.expires(f.date(entry.expiresAt))}`
												: ""}
										</span>
										<span
											className={
												entry.delta < 0
													? "text-destructive"
													: "text-emerald-700 dark:text-emerald-300"
											}
											dir="ltr"
										>
											{entry.delta > 0 ? `+${entry.delta}` : entry.delta}
										</span>
									</li>
								))}
							</ul>
						)}
					</QueryView>
					{ledger.hasNextPage ? (
						<Button
							className="mt-2"
							disabled={ledger.isFetchingNextPage}
							onClick={() => ledger.fetchNextPage()}
							size="sm"
							variant="outline"
						>
							{ledger.isFetchingNextPage ? c.loading : t.olderLedger}
						</Button>
					) : null}
				</div>
			) : null}
		</div>
	);
}
