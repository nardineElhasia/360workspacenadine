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
import { useQuery } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";

import {
	ConfirmButton,
	FormDialog,
	LoadingBlock,
	PageHeader,
	QueryView,
	Section,
	SelectInput,
	StatusBadge,
	TableWrap,
	TextInput,
} from "@/components/app/ui";
import {
	type Person,
	PersonPicker,
} from "@/components/reception/person-picker";
import {
	dayRange,
	zonedTime,
	zonedToIso,
} from "@/components/reception/zoned-time";
import { api, json, unwrap } from "@/lib/api";
import { useFormat } from "@/lib/format";
import { useLocalName, useText } from "@/lib/i18n";
import { commonText, enumLabel, enumText } from "@/lib/messages/common";
import { useApiMutation } from "@/lib/query";
import { useAppSession } from "@/lib/session";

import { NewBooking } from "./new-booking";
import { bookingsText } from "./text";

type Status =
	| "confirmed"
	| "checked_in"
	| "completed"
	| "cancelled"
	| "expired"
	| "no_show";
const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_SPANS = new Set([1, 7, 31]);

const STATUSES: Status[] = [
	"confirmed",
	"checked_in",
	"completed",
	"cancelled",
	"expired",
	"no_show",
];
const STATUS_TONE = {
	cancelled: "neutral",
	checked_in: "success",
	completed: "neutral",
	confirmed: "info",
	expired: "neutral",
	no_show: "danger",
} as const;

interface BookingRow {
	endsAt: string;
	id: string;
	personName: string | null;
	source: string;
	spaceCode: string;
	spaceId: string;
	spaceNameAr: string;
	spaceNameEn: string;
	startsAt: string;
	status: Status;
}

function useBookingActions() {
	const t = useText(bookingsText);
	const invalidate = [["reception"], ["spaces", "availability"]] as const;
	const presence = useApiMutation({
		invalidate,
		mutationFn: (input: {
			action: "check-in" | "check-out" | "vacate";
			id: string;
		}) =>
			unwrap(
				api.reception.bookings[":id"][
					":action{check-in|check-out|vacate}"
				].$post({
					param: { action: input.action, id: input.id },
				})
			),
	});
	const cancel = useApiMutation({
		invalidate,
		mutationFn: (input: { id: string; reason?: string }) =>
			unwrap(
				api.reception.bookings[":id"].cancel.$post(
					{ param: { id: input.id } },
					json(input.reason ? { reason: input.reason } : {})
				)
			),
		successMessage: t.cancelled,
	});
	const reschedule = useApiMutation({
		invalidate,
		mutationFn: (input: { body: object; id: string }) =>
			unwrap(
				api.reception.bookings[":id"].reschedule.$post(
					{ param: { id: input.id } },
					json(input.body)
				)
			),
		successMessage: t.rescheduled,
	});
	const extend = useApiMutation({
		invalidate,
		mutationFn: (input: { id: string; minutes: number }) =>
			unwrap(
				api.reception.bookings[":id"].extend.$post(
					{ param: { id: input.id } },
					json({ minutes: input.minutes })
				)
			),
		successMessage: t.extended,
	});
	return { cancel, extend, presence, reschedule };
}

function RowActions({
	booking,
	daily,
}: {
	booking: BookingRow;
	daily: boolean;
}) {
	const t = useText(bookingsText);
	const session = useAppSession();
	const f = useFormat();
	const { cancel, extend, presence, reschedule } = useBookingActions();
	const canCheckIn = session.can({ attendance: ["check-in"] });
	const canCheckOut = session.can({ attendance: ["check-out"] });
	const canCancel = session.can({ booking: ["cancel-any"] });
	const canCreate = session.can({ booking: ["create-any"] });
	if (booking.status === "confirmed") {
		return (
			<div className="flex flex-wrap gap-1">
				{canCheckIn ? (
					<Button
						onClick={() =>
							presence.mutate({ action: "check-in", id: booking.id })
						}
						size="sm"
					>
						{t.checkIn}
					</Button>
				) : null}
				{canCancel && canCreate ? (
					<FormDialog
						onSubmit={(values) => {
							const body = daily
								? { date: values.date }
								: {
										endsAt: zonedToIso(
											values.date ?? "",
											values.end ?? "",
											f.timeZone
										),
										startsAt: zonedToIso(
											values.date ?? "",
											values.start ?? "",
											f.timeZone
										),
									};
							return reschedule.mutateAsync({ body, id: booking.id });
						}}
						title={t.reschedule}
						trigger={t.reschedule}
						triggerSize="sm"
						triggerVariant="outline"
					>
						<TextInput
							defaultValue={f.dayKey(new Date(booking.startsAt))}
							label={t.date}
							name="date"
							required
							type="date"
						/>
						{daily ? null : (
							<div className="grid grid-cols-2 gap-2">
								<TextInput
									defaultValue={zonedTime(booking.startsAt, f.timeZone)}
									label={t.start}
									name="start"
									required
									type="time"
								/>
								<TextInput
									defaultValue={zonedTime(booking.endsAt, f.timeZone)}
									label={t.end}
									name="end"
									required
									type="time"
								/>
							</div>
						)}
					</FormDialog>
				) : null}
				{canCancel ? (
					<FormDialog
						onSubmit={(values) =>
							cancel.mutateAsync({ id: booking.id, reason: values.reason })
						}
						submitLabel={t.cancel}
						title={t.cancelTitle}
						trigger={t.cancel}
						triggerSize="sm"
						triggerVariant="destructive"
					>
						<TextInput label={t.cancelReason} maxLength={500} name="reason" />
					</FormDialog>
				) : null}
			</div>
		);
	}
	if (booking.status === "checked_in") {
		return (
			<div className="flex flex-wrap gap-1">
				{canCreate ? (
					<FormDialog
						onSubmit={(values) =>
							extend.mutateAsync({
								id: booking.id,
								minutes: Number(values.minutes),
							})
						}
						title={t.extendTitle}
						trigger={t.extend}
						triggerSize="sm"
						triggerVariant="outline"
					>
						<TextInput
							defaultValue="30"
							label={t.extendMinutes}
							max={720}
							min={1}
							name="minutes"
							required
							type="number"
						/>
					</FormDialog>
				) : null}
				{canCheckOut ? (
					<>
						<ConfirmButton
							label={t.checkOut}
							onConfirm={() =>
								presence.mutate({ action: "check-out", id: booking.id })
							}
							title={t.checkOut}
						/>
						<ConfirmButton
							body={t.vacateBody}
							label={t.vacate}
							onConfirm={() =>
								presence.mutate({ action: "vacate", id: booking.id })
							}
							title={t.vacate}
							variant="destructive"
						/>
					</>
				) : null}
			</div>
		);
	}
	return null;
}

/**
 * Date, span and status live in the URL (`?date=…&days=…&status=…`), so refreshing or
 * sharing the link restores the same view. Invalid values fall back to the defaults.
 */
function useBookingFilters(today: string) {
	const params = useSearchParams();
	const pathname = usePathname();
	const rawDate = params.get("date") ?? "";
	const rawDays = Number(params.get("days"));
	const rawStatus = params.get("status") ?? "";
	const date = DAY_KEY.test(rawDate) ? rawDate : today;
	const days = DAY_SPANS.has(rawDays) ? rawDays : 1;
	const status = (STATUSES as string[]).includes(rawStatus)
		? (rawStatus as Status)
		: "";
	const set = (
		key: "date" | "days" | "status",
		value: string,
		initial: string
	) => {
		// Start from the live URL: two quick changes must not overwrite each other.
		const next = new URLSearchParams(window.location.search);
		if (value && value !== initial) {
			next.set(key, value);
		} else {
			next.delete(key);
		}
		const query = next.toString();
		// Native history update: synchronous, and Next.js keeps useSearchParams in step.
		window.history.replaceState(
			null,
			"",
			`${pathname}${query ? `?${query}` : ""}`
		);
	};
	return {
		date,
		days,
		setDate: (value: string) => set("date", value, today),
		setDays: (value: number) => set("days", String(value), "1"),
		setStatus: (value: Status | "") => set("status", value, ""),
		status,
	};
}

export default function ReceptionBookingsPage() {
	return (
		<Suspense fallback={<LoadingBlock />}>
			<ReceptionBookings />
		</Suspense>
	);
}

function ReceptionBookings() {
	const t = useText(bookingsText);
	const c = useText(commonText);
	const e = useText(enumText);
	const f = useFormat();
	const localName = useLocalName();
	const session = useAppSession();
	const { date, days, setDate, setDays, setStatus, status } = useBookingFilters(
		f.dayKey(new Date())
	);
	const [person, setPerson] = useState<Person | null>(null);
	const [showForm, setShowForm] = useState(false);

	const range = dayRange(date, days, f.timeZone);
	const bookings = useQuery({
		queryFn: () =>
			unwrap(
				api.reception.bookings.$get({
					query: {
						...range,
						guestId: person?.kind === "guest" ? person.id : undefined,
						status: status || undefined,
						userId: person?.kind === "member" ? person.id : undefined,
					},
				})
			),
		queryKey: ["reception", "bookings", range, status, person?.id],
	});
	const types = useQuery({
		queryFn: () => unwrap(api.spaces.types.$get({ query: {} })),
		queryKey: ["spaces", "types"],
	});
	const spaces = useQuery({
		queryFn: () => unwrap(api.spaces.$get({ query: {} })),
		queryKey: ["spaces", "list"],
	});
	const dailyTypes = new Set(
		(types.data?.items ?? [])
			.filter((type) => type.bookingMode === "daily")
			.map((type) => type.id)
	);
	const dailySpaces = new Set(
		(spaces.data?.items ?? [])
			.filter((space) => dailyTypes.has(space.spaceTypeId))
			.map((space) => space.id)
	);
	const canCreate = session.can({ booking: ["create-any"] });

	return (
		<div>
			<PageHeader
				actions={
					canCreate ? (
						<Button
							data-testid="toggle-new-booking"
							onClick={() => setShowForm((value) => !value)}
							variant={showForm ? "outline" : "default"}
						>
							<Plus aria-hidden />
							{showForm ? t.hideForm : t.newBooking}
						</Button>
					) : null
				}
				description={t.description}
				title={t.title}
			/>
			{showForm ? (
				<Section title={t.newBooking}>
					<NewBooking onDone={() => setShowForm(false)} />
				</Section>
			) : null}
			<Section>
				<div className="mb-3 grid gap-3 sm:grid-cols-3">
					<TextInput
						label={t.date}
						onChange={(event) =>
							setDate(event.target.value || f.dayKey(new Date()))
						}
						type="date"
						value={date}
					/>
					<SelectInput
						label={t.days}
						onChange={(event) => setDays(Number(event.target.value))}
						options={[
							{ label: t.day1, value: "1" },
							{ label: t.day7, value: "7" },
							{ label: t.day31, value: "31" },
						]}
						value={String(days)}
					/>
					<SelectInput
						label={t.status}
						onChange={(event) => setStatus(event.target.value as Status | "")}
						options={[
							{ label: c.all, value: "" },
							...STATUSES.map((value) => ({
								label: enumLabel(e, "booking", value),
								value,
							})),
						]}
						value={status}
					/>
				</div>
				<div className="mb-3">
					<p className="mb-1 font-medium text-xs">{t.filterPerson}</p>
					<PersonPicker onChange={setPerson} value={person} />
				</div>
				<QueryView
					empty={t.empty}
					isEmpty={(data) => data.items.length === 0}
					query={bookings}
				>
					{(data) => (
						<TableWrap>
							<Table>
								<TableHeader>
									<TableRow>
										<TableHead>{t.person}</TableHead>
										<TableHead>{t.space}</TableHead>
										<TableHead>{t.time}</TableHead>
										<TableHead>{t.status}</TableHead>
										<TableHead>{t.source}</TableHead>
										<TableHead>{c.actions}</TableHead>
									</TableRow>
								</TableHeader>
								<TableBody>
									{(data.items as BookingRow[]).map((booking) => (
										<TableRow data-booking={booking.id} key={booking.id}>
											<TableCell className="font-medium">
												{booking.personName ?? c.none}
											</TableCell>
											<TableCell>
												{localName({
													nameAr: booking.spaceNameAr,
													nameEn: booking.spaceNameEn,
												})}
												<span className="ms-1 text-muted-foreground text-xs">
													{booking.spaceCode}
												</span>
											</TableCell>
											<TableCell className="whitespace-nowrap">
												{f.dateTime(booking.startsAt)} –{" "}
												{f.time(booking.endsAt)}
											</TableCell>
											<TableCell>
												<StatusBadge tone={STATUS_TONE[booking.status]}>
													{enumLabel(e, "booking", booking.status)}
												</StatusBadge>
											</TableCell>
											<TableCell>
												{booking.source === "reception"
													? t.sourceReception
													: t.sourceSelf}
											</TableCell>
											<TableCell>
												<RowActions
													booking={booking}
													daily={dailySpaces.has(booking.spaceId)}
												/>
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
