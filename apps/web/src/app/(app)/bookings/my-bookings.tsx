"use client";

import { Button } from "@360workspacenadine/ui/components/button";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";

import {
	ConfirmButton,
	FormDialog,
	QueryView,
	Section,
	SelectInput,
	StatusBadge,
	TextInput,
} from "@/components/app/ui";
import { zonedTime, zonedToDate } from "@/components/member/zoned-time";
import { api, json, unwrap } from "@/lib/api";
import { useFormat } from "@/lib/format";
import { useLocalName, useText } from "@/lib/i18n";
import { enumLabel, enumText } from "@/lib/messages/common";
import { useApiMutation } from "@/lib/query";

import { BOOKING_KEYS, type SpaceType, useSpaceTypes } from "./new-booking";
import { bookingsText } from "./text";

const DAY_MS = 86_400_000;
const UPCOMING_DAYS = 60;
const PAST_DAYS = 30;
const CHECK_IN_EARLY_MS = 15 * 60_000;
const MAX_EXTENSION_STEPS = 8;

const STATUS_TONE = {
	cancelled: "neutral",
	checked_in: "success",
	completed: "neutral",
	confirmed: "info",
	expired: "neutral",
	no_show: "warning",
} as const;

const fetchBookings = (from: Date, to: Date) => {
	const args = { query: { from: from.toISOString(), to: to.toISOString() } };
	return unwrap(api.bookings.$get(args));
};
type Booking = Awaited<ReturnType<typeof fetchBookings>>["items"][number];

const fetchSpaces = () => unwrap(api.spaces.$get({ query: {} }));

export function MyBookings() {
	const t = useText(bookingsText);
	const [range, setRange] = useState<"upcoming" | "past">("upcoming");
	const { from, to } = useMemo(() => {
		const now = Date.now();
		return range === "upcoming"
			? {
					from: new Date(now - DAY_MS),
					to: new Date(now + UPCOMING_DAYS * DAY_MS),
				}
			: { from: new Date(now - PAST_DAYS * DAY_MS), to: new Date(now) };
	}, [range]);
	const bookings = useQuery({
		queryFn: () => fetchBookings(from, to),
		queryKey: ["bookings", "mine", range],
		refetchInterval: 60_000,
	});
	const spaces = useQuery({
		queryFn: fetchSpaces,
		queryKey: ["spaces", "list"],
	});
	const types = useSpaceTypes();
	const typeOf = (spaceId: string) => {
		const typeId = spaces.data?.items.find(
			(space) => space.id === spaceId
		)?.spaceTypeId;
		return types.data?.items.find((type) => type.id === typeId);
	};
	const items = bookings.data?.items
		.slice()
		.sort((a, b) =>
			range === "upcoming"
				? a.startsAt.localeCompare(b.startsAt)
				: b.startsAt.localeCompare(a.startsAt)
		);

	return (
		<Section
			actions={
				<div className="flex gap-1">
					<Button
						aria-pressed={range === "upcoming"}
						onClick={() => setRange("upcoming")}
						size="sm"
						variant={range === "upcoming" ? "default" : "outline"}
					>
						{t.upcoming}
					</Button>
					<Button
						aria-pressed={range === "past"}
						onClick={() => setRange("past")}
						size="sm"
						variant={range === "past" ? "default" : "outline"}
					>
						{t.past}
					</Button>
				</div>
			}
			title={t.mine}
		>
			<QueryView
				empty={t.noBookings}
				isEmpty={(data) => data.length === 0}
				query={{ ...bookings, data: items }}
			>
				{(data) => (
					<ul className="space-y-2" data-testid="my-bookings">
						{data.map((booking) => (
							<BookingRow
								booking={booking}
								key={booking.id}
								type={typeOf(booking.spaceId)}
							/>
						))}
					</ul>
				)}
			</QueryView>
		</Section>
	);
}

function BookingRow({
	booking,
	type,
}: {
	booking: Booking;
	type: SpaceType | undefined;
}) {
	const t = useText(bookingsText);
	const e = useText(enumText);
	const f = useFormat();
	const localName = useLocalName();
	const now = Date.now();
	const start = new Date(booking.startsAt).getTime();
	const end = new Date(booking.endsAt).getTime();
	const confirmed = booking.status === "confirmed";
	const canChange = confirmed && start > now;
	const canCheckIn = confirmed && now >= start - CHECK_IN_EARLY_MS && now < end;
	const inUse = booking.status === "checked_in";

	const cancel = useApiMutation({
		invalidate: BOOKING_KEYS,
		mutationFn: () =>
			unwrap(
				api.bookings[":id"].cancel.$post(
					{ param: { id: booking.id } },
					json({})
				)
			),
		successMessage: t.cancelled,
	});
	const presence = useApiMutation({
		invalidate: BOOKING_KEYS,
		mutationFn: (action: "check-in" | "check-out") =>
			unwrap(
				api.bookings[":id"][":action{check-in|check-out}"].$post({
					param: { action, id: booking.id },
				})
			),
		successMessage: false,
	});

	return (
		<li
			className="space-y-2 border p-3 text-sm"
			data-booking-status={booking.status}
			key={booking.id}
		>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<span className="font-medium">
					{localName({
						nameAr: booking.spaceNameAr,
						nameEn: booking.spaceNameEn,
					})}{" "}
					<span className="text-muted-foreground text-xs">
						{booking.spaceCode}
					</span>
				</span>
				<StatusBadge tone={STATUS_TONE[booking.status]}>
					{enumLabel(e, "booking", booking.status)}
				</StatusBadge>
			</div>
			<p className="text-muted-foreground">
				{f.dateTime(booking.startsAt)} – {f.time(booking.endsAt)} ·{" "}
				{booking.source === "reception" ? t.source_reception : t.source_self}
			</p>
			{booking.cancelReason ? (
				<p className="text-muted-foreground text-xs">{booking.cancelReason}</p>
			) : null}
			<div className="flex flex-wrap gap-2">
				{canCheckIn ? (
					<Button
						disabled={presence.isPending}
						onClick={() =>
							presence.mutate("check-in", { onSuccess: () => undefined })
						}
						size="sm"
						title={t.checkInHint}
					>
						{t.checkIn}
					</Button>
				) : null}
				{inUse ? (
					<>
						<Button
							disabled={presence.isPending}
							onClick={() => presence.mutate("check-out")}
							size="sm"
							variant="outline"
						>
							{t.checkOut}
						</Button>
						{type?.bookingMode === "slot" ? (
							<ExtendDialog booking={booking} type={type} />
						) : null}
					</>
				) : null}
				{canChange ? (
					<>
						{type ? <RescheduleDialog booking={booking} type={type} /> : null}
						<ConfirmButton
							body={t.cancelBody}
							disabled={cancel.isPending}
							label={t.cancel}
							onConfirm={() => cancel.mutate()}
							title={t.cancelTitle}
							variant="destructive"
						/>
					</>
				) : null}
			</div>
		</li>
	);
}

function ExtendDialog({
	booking,
	type,
}: {
	booking: Booking;
	type: SpaceType;
}) {
	const t = useText(bookingsText);
	const f = useFormat();
	const step = type.slotMinutes ?? 30;
	const options = Array.from(
		{ length: MAX_EXTENSION_STEPS },
		(_, index) => (index + 1) * step
	);
	const extend = useApiMutation({
		invalidate: BOOKING_KEYS,
		mutationFn: (minutes: number) =>
			unwrap(
				api.bookings[":id"].extend.$post(
					{ param: { id: booking.id } },
					json({ minutes })
				)
			),
		successMessage: t.extended,
	});
	return (
		<FormDialog
			onSubmit={(values) => extend.mutateAsync(Number(values.minutes))}
			submitLabel={t.extend}
			title={t.extendTitle}
			trigger={t.extend}
			triggerSize="sm"
			triggerVariant="outline"
		>
			<SelectInput
				label={t.extendMinutes}
				name="minutes"
				options={options.map((minutes) => ({
					label: f.duration(minutes),
					value: String(minutes),
				}))}
			/>
		</FormDialog>
	);
}

function RescheduleDialog({
	booking,
	type,
}: {
	booking: Booking;
	type: SpaceType;
}) {
	const t = useText(bookingsText);
	const f = useFormat();
	const lengthMinutes = Math.round(
		(new Date(booking.endsAt).getTime() -
			new Date(booking.startsAt).getTime()) /
			60_000
	);
	const reschedule = useApiMutation({
		invalidate: BOOKING_KEYS,
		mutationFn: (values: Partial<Record<string, string>>) => {
			const date = values.date ?? "";
			let body: Record<string, string> = { date };
			if (type.bookingMode === "slot") {
				const startsAt = zonedToDate(date, values.start ?? "", f.timeZone);
				const minutes = Number(values.minutes ?? lengthMinutes);
				body = {
					endsAt: new Date(startsAt.getTime() + minutes * 60_000).toISOString(),
					startsAt: startsAt.toISOString(),
				};
			}
			return unwrap(
				api.bookings[":id"].reschedule.$post(
					{ param: { id: booking.id } },
					json(body)
				)
			);
		},
		successMessage: t.rescheduled,
	});
	const step = type.slotMinutes ?? 60;
	const min = Math.max(step, type.minMinutes ?? step);
	const max = type.maxMinutes ?? Math.max(lengthMinutes, step * 8);
	const lengths: number[] = [];
	for (let minutes = min; minutes <= max; minutes += step) {
		lengths.push(minutes);
	}
	return (
		<FormDialog
			description={t.rescheduleBody}
			onSubmit={(values) => reschedule.mutateAsync(values)}
			submitLabel={t.reschedule}
			title={t.rescheduleTitle}
			trigger={t.reschedule}
			triggerSize="sm"
			triggerVariant="outline"
		>
			<TextInput
				defaultValue={f.dayKey(new Date(booking.startsAt))}
				label={t.newDate}
				min={f.dayKey(new Date())}
				name="date"
				required
				type="date"
			/>
			{type.bookingMode === "slot" ? (
				<>
					<TextInput
						defaultValue={zonedTime(booking.startsAt, f.timeZone)}
						label={t.newStart}
						name="start"
						required
						step={step * 60}
						type="time"
					/>
					<SelectInput
						defaultValue={String(lengthMinutes)}
						label={t.duration}
						name="minutes"
						options={lengths.map((minutes) => ({
							label: f.duration(minutes),
							value: String(minutes),
						}))}
					/>
				</>
			) : null}
		</FormDialog>
	);
}
