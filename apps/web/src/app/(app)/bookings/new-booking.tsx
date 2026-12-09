"use client";

import { Button } from "@360workspacenadine/ui/components/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@360workspacenadine/ui/components/dialog";
import { cn } from "@360workspacenadine/ui/lib/utils";
import { useQuery } from "@tanstack/react-query";
import dynamic from "next/dynamic";
import { useMemo, useState } from "react";
import { z } from "zod";

import {
	EmptyNotice,
	Field,
	NativeSelect,
	QueryView,
	Section,
	TextInput,
} from "@/components/app/ui";
import { api, json, unwrap } from "@/lib/api";
import { useFormat } from "@/lib/format";
import { useLocalName, useText } from "@/lib/i18n";
import { enumLabel, enumText } from "@/lib/messages/common";
import { useApiMutation, useErrorText } from "@/lib/query";

import type { AssistantSuggestion } from "./ai-assistant";
import { bookingsText } from "./text";

/**
 * Day 11 AI Booking Assistant: development builds only (the server route is dev-only too).
 * Loaded through a dynamic import in a branch a production build removes, so none of
 * its code or text ships.
 */
const AiBookingAssistant =
	process.env.NODE_ENV === "production"
		? null
		: dynamic(() => import("./ai-assistant").then((m) => m.AiBookingAssistant));

export const BOOKING_KEYS = [
	["bookings"],
	["me", "attendance"],
	["me", "subscriptions"],
] as const;

const fetchTypes = () => unwrap(api.spaces.types.$get({ query: {} }));
export const fetchAvailability = (date: string, spaceTypeId: string) => {
	const args = { query: { date, spaceTypeId } };
	return unwrap(api.spaces.availability.$get(args));
};

export type SpaceType = Awaited<ReturnType<typeof fetchTypes>>["items"][number];
export type Availability = Awaited<ReturnType<typeof fetchAvailability>>;
type AvailableSpace = Availability["spaces"][number];

interface Draft {
	date?: string;
	endsAt?: string;
	label: string;
	space: AvailableSpace;
	startsAt?: string;
}

type DateProblem = "invalid" | "past" | "tooFar";

/** Client check of the booking date (the server repeats it): a real date inside the booking window. */
/** Last bookable day: today plus the type's advance window (default 14 days). */
export function lastBookingDate(today: string, maxAdvanceDays = 14) {
	const limit = new Date(`${today}T12:00:00Z`);
	limit.setUTCDate(limit.getUTCDate() + maxAdvanceDays);
	return limit.toISOString().slice(0, 10);
}

export function bookingDateSchema(today: string, last: string) {
	return z.iso
		.date({ error: "invalid" })
		.refine((value) => value >= today, { error: "past" })
		.refine((value) => value <= last, { error: "tooFar" });
}

/** The request body, as the server's Zod schema expects it (daily or slot booking). */
export const bookingRequestSchema = z.union([
	z.object({ date: z.iso.date(), spaceId: z.uuid() }).strict(),
	z
		.object({
			endsAt: z.iso.datetime({ offset: true }),
			spaceId: z.uuid(),
			startsAt: z.iso.datetime({ offset: true }),
		})
		.strict()
		.refine((value) => Date.parse(value.endsAt) > Date.parse(value.startsAt), {
			path: ["endsAt"],
		}),
]);

const toRequest = (input: Draft) =>
	input.date
		? { date: input.date, spaceId: input.space.id }
		: {
				endsAt: input.endsAt,
				spaceId: input.space.id,
				startsAt: input.startsAt,
			};

export function useSpaceTypes() {
	return useQuery({ queryFn: fetchTypes, queryKey: ["spaces", "types"] });
}

/** Lengths allowed for a slot type starting at `slotIndex`, limited to consecutive free slots. */
export function lengthOptions(
	type: SpaceType,
	slots: AvailableSpace["slots"],
	slotIndex: number
) {
	const step = type.slotMinutes ?? 60;
	const min = Math.max(step, type.minMinutes ?? step);
	const max = type.maxMinutes ?? step * slots.length;
	const options: number[] = [];
	for (let count = 1; slotIndex + count <= slots.length; count += 1) {
		const minutes = count * step;
		if (minutes > max || (slots[slotIndex + count - 1]?.free ?? 0) <= 0) {
			break;
		}
		if (minutes >= min) {
			options.push(minutes);
		}
	}
	return options;
}

export function NewBooking({ today }: { today: string }) {
	const t = useText(bookingsText);
	const localName = useLocalName();
	const types = useSpaceTypes();
	const [typeId, setTypeId] = useState("");
	const [date, setDate] = useState(today);
	const [draft, setDraft] = useState<Draft | null>(null);
	// Latest AI draft, applied to the form below; `round` re-seeds the slot pickers.
	const [suggestion, setSuggestion] = useState<
		(AssistantSuggestion & { round: number }) | null
	>(null);
	const applySuggestion = (next: AssistantSuggestion) => {
		if (next.typeId) {
			setTypeId(next.typeId);
		}
		if (next.date) {
			setDate(next.date);
		}
		setDraft(null);
		setSuggestion((previous) => ({
			...next,
			round: (previous?.round ?? 0) + 1,
		}));
	};
	const type =
		types.data?.items.find((item) => item.id === typeId) ??
		types.data?.items[0];

	const maxDate = useMemo(
		() => lastBookingDate(today, type?.maxAdvanceDays ?? 14),
		[today, type?.maxAdvanceDays]
	);
	const dateCheck = bookingDateSchema(today, maxDate).safeParse(date);
	const dateProblem = dateCheck.success
		? null
		: (dateCheck.error.issues[0]?.message as DateProblem);
	const dateError = {
		invalid: t.dateInvalid,
		past: t.datePast,
		tooFar: t.dateTooFar(maxDate),
	}[dateProblem ?? "invalid"];

	const availability = useQuery({
		// No request for a date the server would refuse.
		enabled: Boolean(type) && dateCheck.success,
		queryFn: () => fetchAvailability(date, type?.id ?? ""),
		queryKey: ["bookings", "availability", type?.id, date],
	});

	return (
		<Section title={t.newBooking}>
			<QueryView
				empty={t.noTypes}
				isEmpty={(data) => data.items.length === 0}
				query={types}
			>
				{({ items }) => (
					<div className="space-y-4">
						{AiBookingAssistant ? (
							<AiBookingAssistant
								onApply={applySuggestion}
								today={today}
								types={items}
							/>
						) : null}
						<div className="grid gap-3 sm:grid-cols-2">
							<Field label={t.spaceType}>
								{(id) => (
									<NativeSelect
										data-testid="space-type"
										id={id}
										onChange={(event) => setTypeId(event.target.value)}
										value={type?.id ?? ""}
									>
										{items.map((item) => (
											<option key={item.id} value={item.id}>
												{localName(item)}
											</option>
										))}
									</NativeSelect>
								)}
							</Field>
							<TextInput
								data-testid="booking-date"
								error={dateProblem ? dateError : undefined}
								label={t.date}
								max={maxDate}
								min={today}
								onChange={(event) => setDate(event.target.value)}
								type="date"
								value={date}
							/>
						</div>
						{type ? <TypeRules type={type} /> : null}
						{type && dateCheck.success ? (
							<QueryView query={availability} rows={4}>
								{(data) => (
									<SpaceList
										data={data}
										onPick={setDraft}
										suggestion={suggestion}
										type={type}
									/>
								)}
							</QueryView>
						) : null}
						<ReviewDialog draft={draft} onClose={() => setDraft(null)} />
					</div>
				)}
			</QueryView>
		</Section>
	);
}

type Suggestion = (AssistantSuggestion & { round: number }) | null;

function SpaceList({
	data,
	onPick,
	suggestion,
	type,
}: {
	data: Availability;
	onPick: (draft: Draft) => void;
	suggestion?: Suggestion;
	type: SpaceType;
}) {
	const t = useText(bookingsText);
	const f = useFormat();
	const localName = useLocalName();
	if (data.spaces.length === 0) {
		return <EmptyNotice>{t.noSpaces}</EmptyNotice>;
	}
	return (
		<div className="space-y-3">
			<p className="text-muted-foreground text-xs">
				{t.hours(f.time(data.opensAt), f.time(data.closesAt))}
			</p>
			{data.spaces.map((space) =>
				type.bookingMode === "daily" ? (
					<DailySpace
						key={space.id}
						name={localName(space)}
						onPick={() =>
							onPick({
								date: data.date,
								label: f.date(data.opensAt),
								space,
							})
						}
						space={space}
					/>
				) : (
					<SlotSpace
						key={`${space.id}-${suggestion?.round ?? 0}`}
						name={localName(space)}
						onPick={onPick}
						space={space}
						suggestion={suggestion}
						type={type}
					/>
				)
			)}
		</div>
	);
}

function DailySpace({
	name,
	onPick,
	space,
}: {
	name: string;
	onPick: () => void;
	space: AvailableSpace;
}) {
	const t = useText(bookingsText);
	const now = Date.now();
	const free = space.slots[0]?.free ?? 0;
	// Self-service bookings cannot start in the past (server rule); same-day desk passes
	// are sold at reception.
	const closed =
		!space.slots[0] || new Date(space.slots[0].startsAt).getTime() <= now;
	return (
		<div
			className="flex flex-wrap items-center justify-between gap-2 border p-3 text-sm"
			data-space={space.code}
		>
			<div>
				<p className="font-medium">{name}</p>
				<p className="text-muted-foreground text-xs">
					{free > 0 ? t.free(free) : t.full}
				</p>
				{closed && space.slots[0] ? (
					<p className="text-muted-foreground text-xs">{t.todayAtReception}</p>
				) : null}
			</div>
			<Button disabled={free <= 0 || closed} onClick={onPick} size="sm">
				{t.bookDay}
			</Button>
		</div>
	);
}

/** Start slot and length an AI draft asks for, if this space can offer them. */
function suggestedSlot(
	space: AvailableSpace,
	type: SpaceType,
	suggestion: Suggestion | undefined
) {
	if (!(suggestion?.startsAt && suggestion.endsAt)) {
		return { index: null, minutes: null, offered: true };
	}
	const start = Date.parse(suggestion.startsAt);
	const index = space.slots.findIndex(
		(slot) =>
			Date.parse(slot.startsAt) === start &&
			slot.free > 0 &&
			Date.parse(slot.endsAt) > Date.now()
	);
	if (index < 0) {
		return { index: null, minutes: null, offered: false };
	}
	const minutes = (Date.parse(suggestion.endsAt) - start) / 60_000;
	const fits = lengthOptions(type, space.slots, index).includes(minutes);
	return { index, minutes: fits ? minutes : null, offered: true };
}

function SlotSpace({
	name,
	onPick,
	space,
	suggestion,
	type,
}: {
	name: string;
	onPick: (draft: Draft) => void;
	space: AvailableSpace;
	suggestion?: Suggestion;
	type: SpaceType;
}) {
	const t = useText(bookingsText);
	const f = useFormat();
	const [seed] = useState(() => suggestedSlot(space, type, suggestion));
	const [startIndex, setStartIndex] = useState<number | null>(seed.index);
	const [minutes, setMinutes] = useState<number | null>(seed.minutes);
	const now = Date.now();
	const options =
		startIndex === null ? [] : lengthOptions(type, space.slots, startIndex);
	const chosen = minutes && options.includes(minutes) ? minutes : options[0];
	const start = startIndex === null ? undefined : space.slots[startIndex];
	return (
		<div className="space-y-2 border p-3 text-sm" data-space={space.code}>
			<p className="font-medium">{name}</p>
			<p className="text-muted-foreground text-xs">{t.pickStart}</p>
			{seed.offered ? null : (
				<p
					className="text-muted-foreground text-xs"
					data-testid="ai-time-not-offered"
				>
					{t.suggestedTimeNotOffered}
				</p>
			)}
			<div className="flex flex-wrap gap-1">
				{space.slots.map((slot, index) => {
					const past = new Date(slot.endsAt).getTime() <= now;
					const disabled = slot.free <= 0 || past;
					return (
						<button
							aria-pressed={startIndex === index}
							className={cn(
								"border px-2 py-1 text-xs tabular-nums disabled:opacity-40",
								startIndex === index
									? "border-primary bg-primary text-primary-foreground"
									: "hover:bg-muted"
							)}
							data-start={slot.startsAt}
							disabled={disabled}
							key={slot.startsAt}
							onClick={() => {
								setStartIndex(index);
								setMinutes(null);
							}}
							title={slot.free > 0 ? t.free(slot.free) : t.full}
							type="button"
						>
							{f.time(slot.startsAt)}
						</button>
					);
				})}
			</div>
			{start ? (
				<div className="flex flex-wrap items-end gap-2">
					<Field label={t.duration}>
						{(id) => (
							<NativeSelect
								className="w-36"
								id={id}
								onChange={(event) => setMinutes(Number(event.target.value))}
								value={chosen ?? ""}
							>
								{options.map((option) => (
									<option key={option} value={option}>
										{f.duration(option)}
									</option>
								))}
							</NativeSelect>
						)}
					</Field>
					<Button
						disabled={!chosen}
						onClick={() => {
							if (!chosen) {
								return;
							}
							const endsAt = new Date(
								new Date(start.startsAt).getTime() + chosen * 60_000
							).toISOString();
							onPick({
								endsAt,
								label: `${f.dateTime(start.startsAt)} – ${f.time(endsAt)}`,
								space,
								startsAt: new Date(start.startsAt).toISOString(),
							});
						}}
						size="sm"
					>
						{t.review}
					</Button>
					{options.length === 0 ? (
						<p className="text-destructive text-xs">{t.slotUnavailable}</p>
					) : null}
				</div>
			) : null}
		</div>
	);
}

/** Overtime terms the booking would freeze, explained before the member confirms. */
export function OvertimeTerms({ spaceId }: { spaceId: string }) {
	const t = useText(bookingsText);
	const f = useFormat();
	const terms = useQuery({
		queryFn: () =>
			unwrap(
				api.spaces[":id"]["overtime-terms"].$get({ param: { id: spaceId } })
			),
		queryKey: ["spaces", spaceId, "overtime-terms"],
	});
	return (
		<QueryView query={terms} rows={2}>
			{({ explanation }) =>
				explanation.billed ? (
					<div className="space-y-1 text-xs" data-testid="overtime-terms">
						<p>
							{t.overtimeExplain(
								f.money(explanation.pricePerUnitDirham),
								explanation.unitMinutes,
								explanation.freeMinutesAfterEnd
							)}
						</p>
						<p>{t.overtimeRate(f.money(explanation.rateDirhamPerHour))}</p>
						<p>
							{t.overtimeCap(
								f.money(explanation.capDirham),
								explanation.capMinutes ? f.duration(explanation.capMinutes) : ""
							)}
						</p>
						<p className="text-muted-foreground">{t.serverClock}</p>
					</div>
				) : (
					<p
						className="text-muted-foreground text-xs"
						data-testid="overtime-terms"
					>
						{t.overtimeNone}
					</p>
				)
			}
		</QueryView>
	);
}

function ReviewDialog({
	draft,
	onClose,
}: {
	draft: Draft | null;
	onClose: () => void;
}) {
	const t = useText(bookingsText);
	const localName = useLocalName();
	const errorText = useErrorText();
	const [invalid, setInvalid] = useState(false);
	const create = useApiMutation({
		invalidate: BOOKING_KEYS,
		mutationFn: (body: z.infer<typeof bookingRequestSchema>) =>
			unwrap(api.bookings.$post({}, json(body))),
		onSuccess: onClose,
		successMessage: t.booked,
	});
	const confirm = () => {
		if (!draft) {
			return;
		}
		const body = bookingRequestSchema.safeParse(toRequest(draft));
		setInvalid(!body.success);
		if (body.success) {
			create.mutate(body.data);
		}
	};
	const close = () => {
		create.reset();
		setInvalid(false);
		onClose();
	};
	return (
		<Dialog
			onOpenChange={(open) => (open ? undefined : close())}
			open={draft !== null}
		>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>{t.reviewTitle}</DialogTitle>
					<DialogDescription>
						{draft ? `${localName(draft.space)} · ${draft.label}` : ""}
					</DialogDescription>
				</DialogHeader>
				{draft ? (
					<div className="space-y-2">
						<h3 className="font-medium text-sm">{t.overtimeTerms}</h3>
						<OvertimeTerms spaceId={draft.space.id} />
					</div>
				) : null}
				{invalid || create.isError ? (
					<p
						className="text-destructive text-xs"
						data-testid="booking-error"
						role="alert"
					>
						{invalid ? t.requestInvalid : errorText(create.error)}
					</p>
				) : null}
				<DialogFooter>
					<Button
						aria-busy={create.isPending}
						data-testid="confirm-booking"
						disabled={create.isPending || !draft}
						onClick={confirm}
					>
						{t.confirm}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}

function TypeRules({ type }: { type: SpaceType }) {
	const t = useText(bookingsText);
	const e = useText(enumText);
	const f = useFormat();
	return (
		<ul className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground text-xs">
			<li>
				{type.bookingMode === "daily"
					? t.modeDaily
					: t.modeSlot(type.slotMinutes ?? 60)}
			</li>
			{type.bookingMode === "slot" && (type.minMinutes || type.maxMinutes) ? (
				<li>
					{t.limits(
						f.duration(type.minMinutes ?? type.slotMinutes ?? 0),
						type.maxMinutes ? f.duration(type.maxMinutes) : "—"
					)}
				</li>
			) : null}
			<li>{t.advance(type.maxAdvanceDays)}</li>
			{type.consumesCredit ? (
				<li>{t.consumes(enumLabel(e, "credit", type.consumesCredit))}</li>
			) : null}
			<li>{t.deadline(f.duration(type.cancellationDeadlineMinutes ?? 0))}</li>
		</ul>
	);
}
