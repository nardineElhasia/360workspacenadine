"use client";

import { useQuery } from "@tanstack/react-query";
import type { Route } from "next";
import Link from "next/link";

import { PageHeader, QueryView, Section, StatCard } from "@/components/app/ui";
import { api, unwrap } from "@/lib/api";
import { useFormat } from "@/lib/format";
import { useText } from "@/lib/i18n";
import { enumLabel, enumText } from "@/lib/messages/common";

import { overviewText } from "./text";

const SUBSCRIPTION_STATUSES = [
	"active",
	"pending_payment",
	"suspended",
	"expired",
	"cancelled",
] as const;

function Linked({
	children,
	href,
}: {
	children: React.ReactNode;
	href: string;
}) {
	return (
		<Link className="block hover:opacity-80" href={href as Route}>
			{children}
		</Link>
	);
}

export default function AdminOverviewPage() {
	const t = useText(overviewText);
	const e = useText(enumText);
	const f = useFormat();
	const overview = useQuery({
		queryFn: () => unwrap(api.admin.insights.overview.$get()),
		queryKey: ["admin", "overview"],
		refetchInterval: 60_000,
	});
	return (
		<div>
			<PageHeader description={t.description} title={t.title} />
			<QueryView query={overview} rows={6}>
				{(data) => (
					<>
						<div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
							<Linked href="/admin/users">
								<StatCard
									label={t.pendingApprovals}
									tone={data.pendingApprovals > 0 ? "warning" : undefined}
									value={f.number(data.pendingApprovals)}
								/>
							</Linked>
							<Linked href="/reception/occupancy">
								<StatCard
									label={t.peopleInside}
									value={f.number(data.peopleInside)}
								/>
							</Linked>
							<Linked href="/reception/bookings">
								<StatCard
									label={t.bookingsToday}
									value={f.number(data.bookingsToday)}
								/>
							</Linked>
							<Linked href="/reception/charges">
								<StatCard
									hint={t.outstanding(f.money(data.outstandingDirham))}
									label={t.openCharges}
									value={f.number(data.openCharges)}
								/>
							</Linked>
							<Linked href="/reception/charges">
								<StatCard
									label={t.chargesInReview}
									tone={data.chargesInReview > 0 ? "danger" : undefined}
									value={f.number(data.chargesInReview)}
								/>
							</Linked>
						</div>
						<Section
							description={t.updated(f.dateTime(data.serverTime))}
							title={t.subscriptions}
						>
							<div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
								{SUBSCRIPTION_STATUSES.map((status) => (
									<Linked
										href={`/admin/subscriptions?status=${status}`}
										key={status}
									>
										<StatCard
											label={enumLabel(e, "sub", status)}
											value={f.number(
												(data.subscriptionsByStatus as Record<string, number>)[
													status
												] ?? 0
											)}
										/>
									</Linked>
								))}
							</div>
						</Section>
					</>
				)}
			</QueryView>
		</div>
	);
}
