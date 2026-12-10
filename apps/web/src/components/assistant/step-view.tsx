"use client";

import { Button } from "@360workspacenadine/ui/components/button";
import { cn } from "@360workspacenadine/ui/lib/utils";
import { useQueries, useQuery } from "@tanstack/react-query";
import {
	CalendarDays,
	CalendarRange,
	Clock,
	Coins,
	LoaderCircle,
	Pencil,
	TriangleAlert,
	Users,
	Wallet,
} from "lucide-react";
import Link from "next/link";
import { type ReactNode, useState } from "react";

import {
	fetchAvailability,
	OvertimeTerms,
	type SpaceType,
} from "@/app/(app)/bookings/new-booking";
import { bookingsText } from "@/app/(app)/bookings/text";
import { api, unwrap } from "@/lib/api";
import { useFormat } from "@/lib/format";
import { useLocalName, useText } from "@/lib/i18n";
import { enumLabel, enumText } from "@/lib/messages/common";

import { dailyBookable, startOptions, type TimeOption } from "./booking-logic";
import {
	type AvailableSpace,
	creditMinutes,
	nextDays,
	type Step,
} from "./conversation";
import { SpaceVisual } from "./space-visual";
import { assistantText } from "./text";

const NEARBY_DAYS = 5;
const NOON = 12;
const EVENING = 17;
const QUICK_DAYS = 4;

/** Noon on the business day, so formatting never slips to the previous date. */
export const dayInstant = (day: string) => `${day}T12:00:00+02:00`;

export interface StepHandlers {
	onConfirm: () => void;
	onDate: (date: string) => void;
	onEdit: () => void;
	onEnd: (time: string) => void;
	onSpace: (space: AvailableSpace) => void;
	onStart: (time: string) => void;
	onType: (type: SpaceType) => void;
}

const chip =
	"rounded-full border bg-background px-3 py-1.5 text-sm tabular-nums transition-colors hover:border-primary/40 hover:bg-brand-soft hover:text-brand-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 disabled:pointer-events-none disabled:opacity-50";
const card =
	"flex w-full items-start gap-3 rounded-xl border bg-card p-3 text-start transition-colors hover:border-primary/40 hover:bg-brand-soft/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60";

export function TypeCards({
	onType,
	options,
}: {
	onType: StepHandlers["onType"];
	options: SpaceType[];
}) {
	const t = useText(bookingsText);
	const e = useText(enumText);
	const localName = useLocalName();
	return (
		<div className="grid gap-2" data-testid="assistant-type-options">
			{options.map((type) => (
				<button
					className={card}
					data-type={type.code}
					key={type.id}
					onClick={() => onType(type)}
					type="button"
				>
					<SpaceVisual code={type.code} daily={type.bookingMode === "daily"} />
					<span className="min-w-0 space-y-0.5">
						<span className="block font-medium text-sm">{localName(type)}</span>
						<span className="block text-muted-foreground text-xs">
							{type.bookingMode === "daily"
								? t.modeDaily
								: t.modeSlot(type.slotMinutes ?? 60)}
						</span>
						{type.consumesCredit ? (
							<span className="block text-muted-foreground text-xs">
								{t.consumes(enumLabel(e, "credit", type.consumesCredit))}
							</span>
						) : null}
					</span>
				</button>
			))}
		</div>
	);
}

export function DatePicker({
	last,
	onDate,
	today,
}: {
	last: string;
	onDate: StepHandlers["onDate"];
	today: string;
}) {
	const t = useText(assistantText);
	const f = useFormat();
	const quick = [today, ...nextDays(today, last, QUICK_DAYS - 1)];
	const label = (day: string, index: number) => {
		if (index === 0) {
			return t.today;
		}
		if (index === 1) {
			return t.tomorrow;
		}
		return f.date(dayInstant(day));
	};
	return (
		<div className="space-y-3" data-testid="assistant-date">
			<div className="flex flex-wrap gap-2">
				{quick.map((day, index) => (
					<button
						className={chip}
						data-day={day}
						key={day}
						onClick={() => onDate(day)}
						type="button"
					>
						{label(day, index)}
					</button>
				))}
			</div>
			<label className="flex items-center gap-2 text-muted-foreground text-xs">
				<CalendarRange aria-hidden className="size-4" />
				<span>{t.pickDay}</span>
				<input
					className="h-9 rounded-lg border border-input bg-background px-2 text-foreground text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 dark:bg-card"
					data-testid="assistant-date-input"
					max={last}
					min={today}
					onChange={(event) => {
						if (event.target.value) {
							onDate(event.target.value);
						}
					}}
					type="date"
				/>
			</label>
		</div>
	);
}

export function TimeChips({
	kind,
	onPick,
	options,
}: {
	kind: "end" | "start";
	onPick: (time: string) => void;
	options: TimeOption[];
}) {
	const t = useText(assistantText);
	const periods = [
		{
			id: "morning",
			label: t.periodMorning,
			test: (hour: number) => hour < NOON,
		},
		{
			id: "afternoon",
			label: t.periodAfternoon,
			test: (hour: number) => hour >= NOON && hour < EVENING,
		},
		{
			id: "evening",
			label: t.periodEvening,
			test: (hour: number) => hour >= EVENING,
		},
	]
		.map((period) => ({
			...period,
			times: options.filter((option) =>
				period.test(Number(option.time.slice(0, 2)))
			),
		}))
		.filter((period) => period.times.length > 0);
	// One part of the day at a time keeps the list short (at most about ten times).
	// End times are few, so they are shown together.
	const [picked, setPicked] = useState<string | null>(null);
	const active =
		periods.find((period) => period.id === picked) ?? periods[0] ?? null;
	const shown =
		kind === "end" || periods.length < 2 ? options : (active?.times ?? []);
	return (
		<div className="space-y-2.5" data-testid={`assistant-${kind}-options`}>
			{kind === "start" && periods.length > 1 ? (
				<div
					aria-label={t.pickPeriod}
					className="inline-flex rounded-xl bg-muted p-1"
					role="tablist"
				>
					{periods.map((period) => (
						<button
							aria-selected={period.id === active?.id}
							className={cn(
								"rounded-lg px-3 py-1.5 font-medium text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
								period.id === active?.id
									? "bg-background text-foreground shadow-xs"
									: "text-muted-foreground hover:text-foreground"
							)}
							data-period={period.id}
							key={period.id}
							onClick={() => setPicked(period.id)}
							role="tab"
							type="button"
						>
							{period.label}
							<span className="ms-1 text-muted-foreground tabular-nums">
								{period.times.length}
							</span>
						</button>
					))}
				</div>
			) : null}
			<div className="grid grid-cols-4 gap-1.5">
				{shown.map((option) => (
					<button
						className={cn(chip, "h-9 rounded-lg px-0 py-0")}
						data-time={option.time}
						dir="ltr"
						key={option.time}
						onClick={() => onPick(option.time)}
						type="button"
					>
						{option.time}
					</button>
				))}
			</div>
		</div>
	);
}

/** When a day is full: the nearest days that still have a bookable space of the type. */
export function NearbyDays({
	date,
	last,
	onDate,
	type,
}: {
	date: string;
	last: string;
	onDate: StepHandlers["onDate"];
	type: SpaceType;
}) {
	const t = useText(assistantText);
	const f = useFormat();
	const days = nextDays(date, last, NEARBY_DAYS);
	const results = useQueries({
		queries: days.map((day) => ({
			queryFn: () => fetchAvailability(day, type.id),
			queryKey: ["bookings", "availability", type.id, day],
		})),
	});
	if (results.some((result) => result.isPending)) {
		return <Spinner />;
	}
	const open = days.filter((_, index) => {
		const data = results[index]?.data;
		if (!data) {
			return false;
		}
		return type.bookingMode === "daily"
			? dailyBookable(data)
			: startOptions(data, type).length > 0;
	});
	if (open.length === 0) {
		return <p className="text-muted-foreground text-sm">{t.dayFullNone}</p>;
	}
	return (
		<div className="space-y-2" data-testid="assistant-nearby-days">
			<p className="text-muted-foreground text-xs">{t.dayFullNext}</p>
			<div className="flex flex-wrap gap-2">
				{open.map((day) => (
					<button
						className={chip}
						data-day={day}
						key={day}
						onClick={() => onDate(day)}
						type="button"
					>
						{f.date(dayInstant(day))}
					</button>
				))}
			</div>
		</div>
	);
}

export function SpaceCards({
	onSpace,
	options,
	type,
}: {
	onSpace: StepHandlers["onSpace"];
	options: AvailableSpace[];
	type?: SpaceType;
}) {
	const t = useText(assistantText);
	const localName = useLocalName();
	return (
		<div className="grid gap-2" data-testid="assistant-spaces">
			{options.map((space) => (
				<button
					className={card}
					data-space={space.code}
					key={space.id}
					onClick={() => onSpace(space)}
					type="button"
				>
					<SpaceVisual
						className="size-12"
						code={type?.code}
						daily={type?.bookingMode === "daily"}
					/>
					<span className="min-w-0">
						<span className="block truncate font-medium text-sm">
							{localName(space)}
						</span>
						<span className="flex items-center gap-1 text-muted-foreground text-xs">
							<Users aria-hidden className="size-3" />
							{t.capacity(space.capacity)}
						</span>
					</span>
				</button>
			))}
		</div>
	);
}

function Row({ children, icon }: { children: ReactNode; icon: ReactNode }) {
	return (
		<div className="flex gap-3">
			<span className="mt-0.5 text-muted-foreground">{icon}</span>
			<div className="min-w-0 flex-1 space-y-0.5">{children}</div>
		</div>
	);
}

/** Credit the booking uses (period length, as the server charges it) and the live balance. */
function CreditRow({ minutes, type }: { minutes: number; type: SpaceType }) {
	const t = useText(assistantText);
	const e = useText(enumText);
	const f = useFormat();
	const subscriptions = useQuery({
		queryFn: () => unwrap(api.me.subscriptions.$get()),
		queryKey: ["me", "subscriptions"],
	});
	const credit = type.consumesCredit;
	const icon = <Coins aria-hidden className="size-4" />;
	if (!credit) {
		return (
			<Row icon={icon}>
				<p className="text-muted-foreground">{t.creditNone}</p>
			</Row>
		);
	}
	const active = subscriptions.data?.items.find(
		(item) => item.status === "active"
	);
	const balance = active?.balances
		? ((active.balances as Record<string, number>)[credit] ?? 0)
		: null;
	const short = balance !== null && balance < minutes;
	const after = short
		? ""
		: ` · ${t.balanceAfter(f.number((balance ?? 0) - minutes))}`;
	return (
		<Row icon={icon}>
			<p data-testid="assistant-credit-use">
				{t.creditUse(f.number(minutes), enumLabel(e, "credit", credit))}
			</p>
			{balance === null ? null : (
				<p className="text-muted-foreground text-xs">
					{t.creditBalance(f.number(balance))}
					{after}
				</p>
			)}
			{short ? (
				<p
					className="rounded-lg bg-warning/10 px-2.5 py-1.5 text-warning text-xs"
					data-testid="assistant-credit-short"
					role="alert"
				>
					{t.creditShort}
				</p>
			) : null}
		</Row>
	);
}

/** Unpaid charges and whether the admin policy pauses new bookings (existing `/me/charges`). */
function StandingRow() {
	const t = useText(assistantText);
	const f = useFormat();
	const charges = useQuery({
		queryFn: () => unwrap(api.me.charges.$get()),
		queryKey: ["me", "charges"],
	});
	const standing = charges.data?.standing;
	if (!standing || standing.outstandingDirham <= 0) {
		return null;
	}
	return (
		<Row icon={<TriangleAlert aria-hidden className="size-4 text-warning" />}>
			<p data-testid="assistant-outstanding">
				{t.outstanding(f.money(standing.outstandingDirham))}
			</p>
			{standing.restrictions.bookings ? (
				<p className="text-warning text-xs">{t.bookingBlocked}</p>
			) : null}
			<Link
				className="text-brand-text text-xs underline-offset-4 hover:underline"
				href="/charges"
			>
				{t.payCharges}
			</Link>
		</Row>
	);
}

/** Booking summary: real space, time, credit use, balance and charges, then explicit confirmation. */
export function Summary({
	busy,
	error,
	onConfirm,
	onEdit,
	step,
}: {
	busy: boolean;
	error: string | null;
	onConfirm: () => void;
	onEdit: () => void;
	step: Extract<Step, { kind: "summary" }>;
}) {
	const t = useText(assistantText);
	const f = useFormat();
	const localName = useLocalName();
	const { range, space, type } = step;
	const daily = type.bookingMode === "daily";
	const minutes = creditMinutes(range);
	// Same cached query as the credit row: when the balance cannot cover the booking,
	// editing becomes the main action (the server would refuse; nothing is blocked here).
	const subscriptions = useQuery({
		queryFn: () => unwrap(api.me.subscriptions.$get()),
		queryKey: ["me", "subscriptions"],
	});
	const balances = subscriptions.data?.items.find(
		(item) => item.status === "active"
	)?.balances as Record<string, number> | undefined;
	const short =
		type.consumesCredit !== null &&
		balances !== undefined &&
		(balances[type.consumesCredit] ?? 0) < minutes;
	return (
		<div
			className="overflow-hidden rounded-2xl border bg-card text-sm shadow-xs"
			data-testid="assistant-summary"
		>
			<div className="space-y-1 border-b bg-muted/40 px-4 py-3.5">
				<p className="font-medium text-muted-foreground text-xs">
					{t.summaryTitle}
				</p>
				<p className="font-heading font-semibold text-base">
					{localName(space)}
					<span className="ms-1.5 font-normal font-sans text-muted-foreground text-xs">
						{localName(type)}
					</span>
				</p>
				<p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-medium">
					<CalendarDays aria-hidden className="size-4 text-brand-text" />
					<span>{f.date(range.startsAt)}</span>
					<span className="text-muted-foreground" dir="auto">
						{daily
							? t.fullDay(f.time(range.startsAt), f.time(range.endsAt))
							: `${f.time(range.startsAt)} – ${f.time(range.endsAt)} · ${f.duration(minutes)}`}
					</span>
				</p>
			</div>
			<div className="space-y-3 px-4 py-3.5">
				<CreditRow minutes={minutes} type={type} />
				<StandingRow />
				<Row icon={<Wallet aria-hidden className="size-4" />}>
					<p className="text-muted-foreground text-xs">{t.payment}</p>
				</Row>
				<Row icon={<Clock aria-hidden className="size-4" />}>
					<p className="font-medium text-xs">{t.overtime}</p>
					<OvertimeTerms spaceId={space.id} />
					{type.cancellationDeadlineMinutes ? (
						<p className="text-muted-foreground text-xs">
							{t.cancellation(f.duration(type.cancellationDeadlineMinutes))}
						</p>
					) : null}
				</Row>
			</div>
			<div className="space-y-3 border-t px-4 py-3.5">
				{error ? (
					<p
						className="rounded-lg bg-brand-soft px-3 py-2 text-brand-text text-xs"
						data-testid="assistant-booking-error"
						role="alert"
					>
						{error}
					</p>
				) : null}
				<div className="flex items-center gap-2">
					<Button
						aria-busy={busy}
						className="h-10 flex-1"
						data-testid="assistant-confirm"
						disabled={busy}
						onClick={onConfirm}
						variant={short ? "outline" : "default"}
					>
						{busy ? (
							<LoaderCircle aria-hidden className="motion-safe:animate-spin" />
						) : null}
						{busy ? t.confirming : t.confirm}
					</Button>
					<Button
						className={cn("h-10", short && "flex-1")}
						data-testid="assistant-edit"
						disabled={busy}
						onClick={onEdit}
						variant={short ? "default" : "outline"}
					>
						<Pencil aria-hidden />
						{t.edit}
					</Button>
				</div>
				<p className="text-muted-foreground text-xs">{t.confirmHint}</p>
			</div>
		</div>
	);
}

export function Spinner() {
	return (
		<LoaderCircle
			aria-hidden
			className="size-4 text-muted-foreground motion-safe:animate-spin"
		/>
	);
}
