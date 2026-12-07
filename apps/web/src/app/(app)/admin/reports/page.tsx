"use client";

import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "@360workspacenadine/ui/components/table";
import { useQuery } from "@tanstack/react-query";

import { Bar, DayRangeFields, useDayRange } from "@/components/admin/shared";
import {
	EmptyNotice,
	PageHeader,
	QueryView,
	Section,
	StatCard,
	TableWrap,
} from "@/components/app/ui";
import { api, unwrap } from "@/lib/api";
import { useFormat } from "@/lib/format";
import { useLocalName, useText } from "@/lib/i18n";
import { enumLabel, enumText } from "@/lib/messages/common";
import { useAppSession } from "@/lib/session";

import { reportsText } from "./text";

const MINUTES_PER_HOUR = 60;

type Range = ReturnType<typeof useDayRange>;

function FinanceReport({ range }: { range: Range }) {
	const t = useText(reportsText);
	const e = useText(enumText);
	const f = useFormat();
	const report = useQuery({
		queryFn: () =>
			unwrap(
				api.admin.reports.finance.$get({
					query: { from: range.from, to: range.to },
				})
			),
		queryKey: ["admin", "reports", "finance", range.from, range.to],
	});
	return (
		<Section title={t.finance}>
			<QueryView query={report}>
				{(data) => (
					<div className="space-y-3">
						<div className="grid grid-cols-3 gap-3">
							<StatCard
								label={t.received}
								value={f.money(data.receivedDirham)}
							/>
							<StatCard
								label={t.refunded}
								value={f.money(data.refundedDirham)}
							/>
							<StatCard label={t.net} value={f.money(data.netDirham)} />
						</div>
						{data.byMethod.length === 0 ? (
							<EmptyNotice>{t.noData}</EmptyNotice>
						) : (
							<TableWrap>
								<Table>
									<TableHeader>
										<TableRow>
											<TableHead>{t.kind}</TableHead>
											<TableHead>{t.method}</TableHead>
											<TableHead>{t.count}</TableHead>
											<TableHead>{t.total}</TableHead>
										</TableRow>
									</TableHeader>
									<TableBody>
										{data.byMethod.map((row) => (
											<TableRow key={`${row.kind}-${row.method}`}>
												<TableCell>
													{row.kind === "payment" ? t.payment : t.refund}
												</TableCell>
												<TableCell>
													{enumLabel(e, "method", row.method)}
												</TableCell>
												<TableCell>{f.number(row.count)}</TableCell>
												<TableCell>{f.money(row.totalDirham)}</TableCell>
											</TableRow>
										))}
									</TableBody>
								</Table>
							</TableWrap>
						)}
					</div>
				)}
			</QueryView>
		</Section>
	);
}

function OvertimeReport({ range }: { range: Range }) {
	const t = useText(reportsText);
	const f = useFormat();
	const report = useQuery({
		queryFn: () =>
			unwrap(
				api.admin.overtime.report.$get({
					query: { from: range.from, to: range.to },
				})
			),
		queryKey: ["admin", "reports", "overtime", range.from, range.to],
	});
	return (
		<Section title={t.overtime}>
			<QueryView query={report}>
				{(data) => (
					<div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
						<StatCard label={t.sessions} value={f.number(data.sessions)} />
						<StatCard
							label={t.billableMinutes}
							value={f.number(data.billableMinutes)}
						/>
						<StatCard label={t.billed} value={f.money(data.billedDirham)} />
						<StatCard label={t.due} value={f.money(data.dueDirham)} />
						<StatCard label={t.paid} value={f.money(data.paidDirham)} />
						<StatCard
							label={t.inReview}
							tone={data.inReview > 0 ? "warning" : undefined}
							value={f.number(data.inReview)}
						/>
						<StatCard
							label={t.unauthorized}
							value={f.number(data.unauthorized)}
						/>
					</div>
				)}
			</QueryView>
		</Section>
	);
}

function UsageReport({ range }: { range: Range }) {
	const t = useText(reportsText);
	const e = useText(enumText);
	const f = useFormat();
	const localName = useLocalName();
	const report = useQuery({
		queryFn: () =>
			unwrap(
				api.admin.insights.usage.$get({
					query: { from: range.from, to: range.to },
				})
			),
		queryKey: ["admin", "reports", "usage", range.from, range.to],
	});
	return (
		<Section title={t.usage}>
			<QueryView query={report}>
				{(data) => {
					const maxBookings = Math.max(
						0,
						...data.bySpaceType.map((row) => row.count)
					);
					const maxVisits = Math.max(
						0,
						...data.visitsByDay.map((row) => row.members + row.guests)
					);
					return (
						<div className="space-y-4">
							<p className="text-muted-foreground text-sm">
								{t.activeSpaces(data.activeSpaces)}
							</p>
							<h3 className="font-medium text-sm">{t.bySpaceType}</h3>
							{data.bySpaceType.length === 0 ? (
								<EmptyNotice>{t.noData}</EmptyNotice>
							) : (
								<TableWrap>
									<Table>
										<TableHeader>
											<TableRow>
												<TableHead>{t.spaceType}</TableHead>
												<TableHead>{t.status}</TableHead>
												<TableHead>{t.bookings}</TableHead>
												<TableHead>{t.hours}</TableHead>
												<TableHead className="w-1/3" />
											</TableRow>
										</TableHeader>
										<TableBody>
											{data.bySpaceType.map((row) => (
												<TableRow key={`${row.nameEn}-${row.status}`}>
													<TableCell>{localName(row)}</TableCell>
													<TableCell>
														{enumLabel(e, "booking", row.status)}
													</TableCell>
													<TableCell>{f.number(row.count)}</TableCell>
													<TableCell>
														{f.number(
															Math.round(row.minutes / MINUTES_PER_HOUR)
														)}
													</TableCell>
													<TableCell>
														<Bar max={maxBookings} value={row.count} />
													</TableCell>
												</TableRow>
											))}
										</TableBody>
									</Table>
								</TableWrap>
							)}
							<h3 className="font-medium text-sm">{t.visitsByDay}</h3>
							{data.visitsByDay.length === 0 ? (
								<EmptyNotice>{t.noData}</EmptyNotice>
							) : (
								<TableWrap>
									<Table>
										<TableHeader>
											<TableRow>
												<TableHead>{t.day}</TableHead>
												<TableHead>{t.members}</TableHead>
												<TableHead>{t.guests}</TableHead>
												<TableHead className="w-1/3" />
											</TableRow>
										</TableHeader>
										<TableBody>
											{data.visitsByDay.map((row) => (
												<TableRow key={row.day}>
													<TableCell dir="ltr">{row.day}</TableCell>
													<TableCell>{f.number(row.members)}</TableCell>
													<TableCell>{f.number(row.guests)}</TableCell>
													<TableCell>
														<Bar
															max={maxVisits}
															value={row.members + row.guests}
														/>
													</TableCell>
												</TableRow>
											))}
										</TableBody>
									</Table>
								</TableWrap>
							)}
						</div>
					);
				}}
			</QueryView>
		</Section>
	);
}

export default function AdminReportsPage() {
	const t = useText(reportsText);
	const session = useAppSession();
	const range = useDayRange(30);
	const finance = session.has("report.finance");
	return (
		<div>
			<PageHeader description={t.description} title={t.title} />
			<div className="mb-4">
				<DayRangeFields range={range} />
			</div>
			{finance ? (
				<>
					<FinanceReport range={range} />
					<OvertimeReport range={range} />
				</>
			) : (
				<p className="mb-4 text-muted-foreground text-sm">{t.noPermission}</p>
			)}
			{session.can({ report: ["read"] }) ? <UsageReport range={range} /> : null}
		</div>
	);
}
