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

import {
	LinkButton,
	PageHeader,
	type QueryLike,
	QueryView,
	Section,
	StatCard,
	StatusBadge,
	TableWrap,
} from "@/components/app/ui";
import { clockText, useServerNow } from "@/components/member/use-server-clock";
import { api, unwrap } from "@/lib/api";
import { useFormat } from "@/lib/format";
import { useLocalName, useText } from "@/lib/i18n";
import { enumLabel, enumText } from "@/lib/messages/common";

import { attendanceText } from "./text";

const LIVE_REFRESH_MS = 20_000;
const VISITS_LIMIT = "50";

const fetchAttendance = () => unwrap(api.me.attendance.$get());
const fetchVisits = () => {
	const args = { query: { limit: VISITS_LIMIT } };
	return unwrap(api.me.visits.$get(args));
};
type Attendance = Awaited<ReturnType<typeof fetchAttendance>>;
type Visits = Awaited<ReturnType<typeof fetchVisits>>;

export default function AttendancePage() {
	const t = useText(attendanceText);
	const attendance = useQuery({
		queryFn: fetchAttendance,
		queryKey: ["me", "attendance"],
		refetchInterval: LIVE_REFRESH_MS,
	});
	const visits = useQuery({
		queryFn: fetchVisits,
		queryKey: ["me", "visits"],
	});

	return (
		<div>
			<PageHeader
				actions={
					<LinkButton href="/bookings" size="sm" variant="outline">
						{t.manage}
					</LinkButton>
				}
				description={t.description}
				title={t.title}
			/>
			<QueryView query={attendance}>{(data) => <Live data={data} />}</QueryView>
			<VisitHistory query={visits} />
		</div>
	);
}

function Live({ data }: { data: Attendance }) {
	const t = useText(attendanceText);
	const f = useFormat();
	const now = useServerNow(data.serverTime);
	return (
		<>
			<Section title={t.now}>
				<div
					className="flex flex-wrap items-center gap-2 text-sm"
					data-testid="presence"
				>
					<StatusBadge tone={data.visit ? "success" : "neutral"}>
						{data.visit ? t.inside : t.outside}
					</StatusBadge>
					{data.visit ? (
						<span>{t.since(f.time(data.visit.checkedInAt))}</span>
					) : null}
				</div>
				<p className="mt-2 text-muted-foreground text-xs">{t.serverClock}</p>
			</Section>
			<Section title={t.activeBookings}>
				{data.bookings.length === 0 ? (
					<p className="text-muted-foreground text-sm" data-state="empty">
						{t.noBookings}
					</p>
				) : (
					<ul className="space-y-3">
						{data.bookings.map((booking) => (
							<BookingCard booking={booking} key={booking.id} now={now} />
						))}
					</ul>
				)}
			</Section>
		</>
	);
}

function VisitHistory({ query }: { query: QueryLike<Visits> }) {
	const t = useText(attendanceText);
	const e = useText(enumText);
	const f = useFormat();
	const localName = useLocalName();
	return (
		<Section title={t.history}>
			<QueryView
				empty={t.noVisits}
				isEmpty={(data) => data.items.length === 0}
				query={query}
			>
				{({ items }) => (
					<TableWrap>
						<Table>
							<TableHeader>
								<TableRow>
									<TableHead>{t.entered}</TableHead>
									<TableHead>{t.left}</TableHead>
									<TableHead>{t.duration}</TableHead>
									<TableHead>{t.location}</TableHead>
									<TableHead>{t.method}</TableHead>
								</TableRow>
							</TableHeader>
							<TableBody>
								{items.map((visit) => {
									const minutes = visit.checkedOutAt
										? (new Date(visit.checkedOutAt).getTime() -
												new Date(visit.checkedInAt).getTime()) /
											60_000
										: null;
									return (
										<TableRow key={visit.id}>
											<TableCell>{f.dateTime(visit.checkedInAt)}</TableCell>
											<TableCell>
												{visit.checkedOutAt
													? f.time(visit.checkedOutAt)
													: t.stillInside}
												{visit.reviewFlaggedAt ? (
													<span className="ms-1">
														<StatusBadge tone="warning">
															{t.flagged}
														</StatusBadge>
													</span>
												) : null}
											</TableCell>
											<TableCell>
												{minutes === null ? "—" : f.duration(minutes)}
											</TableCell>
											<TableCell>
												{localName({
													nameAr: visit.locationNameAr,
													nameEn: visit.locationNameEn,
												}) || "—"}
											</TableCell>
											<TableCell>
												{enumLabel(e, "access", visit.checkInMethod)}
												{visit.checkOutMethod
													? ` / ${enumLabel(e, "access", visit.checkOutMethod)}`
													: ""}
											</TableCell>
										</TableRow>
									);
								})}
							</TableBody>
						</Table>
					</TableWrap>
				)}
			</QueryView>
		</Section>
	);
}

type LiveBooking = Attendance["bookings"][number];

function BookingCard({ booking, now }: { booking: LiveBooking; now: number }) {
	const t = useText(attendanceText);
	const e = useText(enumText);
	const f = useFormat();
	const start = new Date(booking.startsAt).getTime();
	const end = new Date(booking.endsAt).getTime();
	const started = now >= start;
	const { overtime, overtimeTerms: terms } = booking;
	return (
		<li className="space-y-3 border p-3 text-sm" data-booking={booking.id}>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<span className="font-medium">{booking.spaceCode}</span>
				<StatusBadge
					tone={booking.status === "checked_in" ? "success" : "info"}
				>
					{enumLabel(e, "booking", booking.status)}
				</StatusBadge>
			</div>
			<p className="text-muted-foreground">
				{f.dateTime(booking.startsAt)} – {f.time(booking.endsAt)}
			</p>
			{booking.originalEndsAt === booking.endsAt ? null : (
				<p className="text-muted-foreground text-xs">
					{t.extendedFrom(f.time(booking.originalEndsAt))}
				</p>
			)}
			<div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
				<StatCard
					hint={now >= end ? t.ended : undefined}
					label={started ? t.timeLeft : t.startsIn}
					value={
						<span data-testid="countdown" dir="ltr">
							{now >= end
								? "0:00"
								: clockText(((started ? end : start) - now) / 1000)}
						</span>
					}
				/>
				{overtime ? (
					<>
						<StatCard
							label={t.overtime}
							tone={overtime.status === "review" ? "warning" : undefined}
							value={
								{
									closed: t.closed,
									review: t.review,
									running: t.running,
								}[overtime.status]
							}
						/>
						<StatCard
							hint={`${t.elapsed}: ${f.duration(Math.max(0, overtime.elapsedMinutes))}`}
							label={t.billable}
							value={f.duration(overtime.billableMinutes ?? 0)}
						/>
						<StatCard
							label={t.estimate}
							tone="warning"
							value={f.money(overtime.estimatedAmountDirham)}
						/>
					</>
				) : null}
			</div>
			{overtime ? (
				<dl className="grid grid-cols-2 gap-1 text-xs">
					<dt className="text-muted-foreground">{t.rate}</dt>
					<dd>{f.money(overtime.rateDirhamPerHour)}</dd>
					<dt className="text-muted-foreground">{t.cap}</dt>
					<dd>
						{t.capValue(
							f.money(overtime.autoChargeCapDirham),
							overtime.autoChargeCapMinutes
								? f.duration(overtime.autoChargeCapMinutes)
								: ""
						)}
					</dd>
					<dt className="text-muted-foreground">{t.billingStarts("")}</dt>
					<dd>{f.time(overtime.billingStartsAt)}</dd>
				</dl>
			) : null}
			{overtime?.unauthorizedSince ? (
				<p
					className="border border-destructive/40 bg-destructive/5 p-2 text-destructive"
					role="alert"
				>
					{t.unauthorized(f.time(overtime.unauthorizedSince))}
				</p>
			) : null}
			{!overtime && terms ? (
				<p className="text-muted-foreground text-xs">
					{t.terms(
						f.money(terms.rateDirhamPerHour),
						terms.unitMinutes,
						terms.graceMinutes
					)}
				</p>
			) : null}
			{overtime || terms ? null : (
				<p className="text-muted-foreground text-xs">{t.noOvertimeTerms}</p>
			)}
		</li>
	);
}
