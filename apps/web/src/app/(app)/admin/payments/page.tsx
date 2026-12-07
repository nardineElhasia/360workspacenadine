"use client";

import { Button } from "@360workspacenadine/ui/components/button";
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "@360workspacenadine/ui/components/table";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";

import { DayRangeFields, useDayRange } from "@/components/admin/shared";
import {
	PageHeader,
	QueryView,
	StatCard,
	StatusBadge,
	TableWrap,
} from "@/components/app/ui";
import { api, unwrap } from "@/lib/api";
import { useFormat } from "@/lib/format";
import { useText } from "@/lib/i18n";
import { commonText, enumLabel, enumText } from "@/lib/messages/common";
import { useAppSession } from "@/lib/session";

import { paymentsText } from "./text";

export default function AdminPaymentsPage() {
	const t = useText(paymentsText);
	const c = useText(commonText);
	const e = useText(enumText);
	const f = useFormat();
	const session = useAppSession();
	const range = useDayRange(30);
	const list = useInfiniteQuery({
		getNextPageParam: (page: { nextCursor: string | null }) =>
			page.nextCursor ?? undefined,
		initialPageParam: "",
		queryFn: ({ pageParam }) => {
			// The route reads its query itself, so the client does not type it.
			const args = {
				query: {
					cursor: pageParam || undefined,
					from: range.from,
					limit: "100",
					to: range.to,
				},
			};
			return unwrap(api.admin.payments.$get(args));
		},
		queryKey: ["admin", "payments", range.from, range.to],
	});
	const report = useQuery({
		enabled: session.has("report.finance"),
		queryFn: () =>
			unwrap(
				api.admin.reports.finance.$get({
					query: { from: range.from, to: range.to },
				})
			),
		queryKey: ["admin", "reports", "finance", range.from, range.to],
	});
	const rows = list.data?.pages.flatMap((page) => page.items) ?? [];
	const sum = (kind: "payment" | "refund") =>
		rows
			.filter((row) => row.kind === kind)
			.reduce((total, row) => total + row.amountDirham, 0);
	const totals = report.data
		? {
				net: report.data.netDirham,
				received: report.data.receivedDirham,
				refunded: report.data.refundedDirham,
			}
		: {
				net: sum("payment") - sum("refund"),
				received: sum("payment"),
				refunded: sum("refund"),
			};
	return (
		<div>
			<PageHeader description={t.description} title={t.title} />
			<div className="mb-4">
				<DayRangeFields range={range} />
			</div>
			<div className="mb-1 grid grid-cols-3 gap-3">
				<StatCard label={t.received} value={f.money(totals.received)} />
				<StatCard label={t.refunded} value={f.money(totals.refunded)} />
				<StatCard label={t.net} value={f.money(totals.net)} />
			</div>
			<p className="mb-4 text-muted-foreground text-xs">
				{report.data ? t.totalsNote : t.loadedTotals}
			</p>
			<QueryView
				empty={t.empty}
				isEmpty={(data) => data.items.length === 0}
				query={{ ...list, data: list.data ? { items: rows } : undefined }}
			>
				{(data) => (
					<>
						<TableWrap>
							<Table>
								<TableHeader>
									<TableRow>
										<TableHead>{t.time}</TableHead>
										<TableHead>{t.kind}</TableHead>
										<TableHead>{t.method}</TableHead>
										<TableHead>{t.amount}</TableHead>
										<TableHead>{t.for}</TableHead>
										<TableHead>{t.reference}</TableHead>
									</TableRow>
								</TableHeader>
								<TableBody>
									{data.items.map((row) => (
										<TableRow key={row.id}>
											<TableCell>{f.dateTime(row.receivedAt)}</TableCell>
											<TableCell>
												<StatusBadge
													tone={row.kind === "payment" ? "success" : "warning"}
												>
													{row.kind === "payment" ? t.payment : t.refund}
												</StatusBadge>
											</TableCell>
											<TableCell>
												{enumLabel(e, "method", row.method)}
											</TableCell>
											<TableCell className="tabular-nums">
												{f.money(row.amountDirham)}
											</TableCell>
											<TableCell>
												{row.subscriptionId ? t.subscription : t.charge}
											</TableCell>
											<TableCell>
												{row.reference ?? row.note ?? c.none}
											</TableCell>
										</TableRow>
									))}
								</TableBody>
							</Table>
						</TableWrap>
						{list.hasNextPage ? (
							<Button
								className="mt-3"
								onClick={() => list.fetchNextPage()}
								variant="outline"
							>
								{list.isFetchingNextPage ? c.loading : c.more}
							</Button>
						) : null}
					</>
				)}
			</QueryView>
		</div>
	);
}
