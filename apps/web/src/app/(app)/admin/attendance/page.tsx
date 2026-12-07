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

import { DayRangeFields, useDayRange } from "@/components/admin/shared";
import {
	PageHeader,
	QueryView,
	Section,
	StatusBadge,
	TableWrap,
} from "@/components/app/ui";
import { api, unwrap } from "@/lib/api";
import { useFormat } from "@/lib/format";
import { useLocalName, useText } from "@/lib/i18n";
import { enumLabel, enumText } from "@/lib/messages/common";

import { attendanceText } from "./text";

const LIMIT = 200;

export default function AdminAttendancePage() {
	const t = useText(attendanceText);
	const e = useText(enumText);
	const f = useFormat();
	const localName = useLocalName();
	const range = useDayRange(7);
	const query = { from: range.from, limit: String(LIMIT), to: range.to };
	const visits = useQuery({
		queryFn: () => unwrap(api.reception.visits.$get({ query })),
		queryKey: ["admin", "attendance", "visits", range.from, range.to],
	});
	const events = useQuery({
		queryFn: () => unwrap(api.reception["access-events"].$get({ query })),
		queryKey: ["admin", "attendance", "events", range.from, range.to],
	});
	const denyLabel = (reason: string | null) =>
		reason
			? (((t as Record<string, unknown>)[`deny_${reason}`] as
					| string
					| undefined) ?? reason)
			: "";
	return (
		<div>
			<PageHeader description={t.description} title={t.title} />
			<div className="mb-4">
				<DayRangeFields range={range} />
				<p className="mt-1 text-muted-foreground text-xs">
					{t.limitNote(LIMIT)}
				</p>
			</div>
			<Section title={t.visits}>
				<QueryView
					empty={t.emptyVisits}
					isEmpty={(data) => data.items.length === 0}
					query={visits}
				>
					{(data) => (
						<TableWrap>
							<Table>
								<TableHeader>
									<TableRow>
										<TableHead>{t.person}</TableHead>
										<TableHead>{t.checkedIn}</TableHead>
										<TableHead>{t.checkedOut}</TableHead>
										<TableHead>{t.method}</TableHead>
										<TableHead>{t.location}</TableHead>
									</TableRow>
								</TableHeader>
								<TableBody>
									{data.items.map((visit) => (
										<TableRow key={visit.id}>
											<TableCell className="font-medium">
												{visit.personName ?? "—"}
												{visit.guestId ? (
													<span className="ms-1 text-muted-foreground">
														({t.guest})
													</span>
												) : null}
											</TableCell>
											<TableCell>{f.dateTime(visit.checkedInAt)}</TableCell>
											<TableCell>
												{visit.checkedOutAt ? (
													f.dateTime(visit.checkedOutAt)
												) : (
													<StatusBadge
														tone={visit.reviewFlaggedAt ? "danger" : "info"}
													>
														{visit.reviewFlaggedAt ? t.flagged : t.inside}
													</StatusBadge>
												)}
											</TableCell>
											<TableCell>
												{enumLabel(e, "access", visit.checkInMethod)}
												{visit.checkOutMethod
													? ` / ${enumLabel(e, "access", visit.checkOutMethod)}`
													: ""}
											</TableCell>
											<TableCell>
												{localName({
													nameAr: visit.locationNameAr,
													nameEn: visit.locationNameEn,
												}) || "—"}
											</TableCell>
										</TableRow>
									))}
								</TableBody>
							</Table>
						</TableWrap>
					)}
				</QueryView>
			</Section>
			<Section title={t.events}>
				<QueryView
					empty={t.emptyEvents}
					isEmpty={(data) => data.items.length === 0}
					query={events}
				>
					{(data) => (
						<TableWrap>
							<Table>
								<TableHeader>
									<TableRow>
										<TableHead>{t.time}</TableHead>
										<TableHead>{t.person}</TableHead>
										<TableHead>{t.direction}</TableHead>
										<TableHead>{t.method}</TableHead>
										<TableHead>{t.result}</TableHead>
										<TableHead>{t.reason}</TableHead>
									</TableRow>
								</TableHeader>
								<TableBody>
									{data.items.map((event) => (
										<TableRow data-result={event.result} key={event.id}>
											<TableCell>{f.dateTime(event.occurredAt)}</TableCell>
											<TableCell>{event.personName ?? "—"}</TableCell>
											<TableCell>
												{enumLabel(e, "direction", event.direction)}
											</TableCell>
											<TableCell>
												{enumLabel(e, "access", event.method)}
											</TableCell>
											<TableCell>
												<StatusBadge
													tone={
														event.result === "granted" ? "success" : "danger"
													}
												>
													{event.result === "granted" ? t.granted : t.denied}
												</StatusBadge>
											</TableCell>
											<TableCell>
												{denyLabel(event.denyReason)}
												{event.doorConfirmedAt ? ` · ${t.doorConfirmed}` : ""}
											</TableCell>
										</TableRow>
									))}
								</TableBody>
							</Table>
						</TableWrap>
					)}
				</QueryView>
			</Section>
		</div>
	);
}
