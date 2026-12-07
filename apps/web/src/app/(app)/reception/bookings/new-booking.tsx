"use client";

import { Button } from "@360workspacenadine/ui/components/button";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import {
	ErrorNotice,
	LoadingBlock,
	SelectInput,
	TextInput,
} from "@/components/app/ui";
import {
	type Person,
	PersonPicker,
	StandingNote,
} from "@/components/reception/person-picker";
import { api, json, unwrap } from "@/lib/api";
import { dinarsToDirhams, useFormat } from "@/lib/format";
import { useLocalName, useText } from "@/lib/i18n";
import { commonText, enumText } from "@/lib/messages/common";
import { useApiMutation } from "@/lib/query";
import { useAppSession } from "@/lib/session";

import { bookingsText } from "./text";

const MAX_SLOTS = 12;

type Method = "cash" | "bank_transfer" | "card_terminal";
type Period = { date: string } | { endsAt: string; startsAt: string };

interface Slot {
	endsAt: string;
	free: number;
	startsAt: string;
}

interface GuestTerms {
	discount: string;
	discountReason: string;
	method: Method;
	pay: string;
	reference: string;
}

const EMPTY_TERMS: GuestTerms = {
	discount: "",
	discountReason: "",
	method: "cash",
	pay: "",
	reference: "",
};

function periodOf(
	daily: boolean,
	date: string,
	slots: Slot[],
	startIndex: number,
	slotCount: number
): Period | null {
	const first = slots[startIndex];
	const last = slots[Math.min(startIndex + slotCount - 1, slots.length - 1)];
	if (!(first && last)) {
		return null;
	}
	if (daily) {
		return { date };
	}
	return { endsAt: last.endsAt, startsAt: first.startsAt };
}

function SlotChooser({
	daily,
	onSlotCount,
	onStart,
	slotCount,
	slots,
	startIndex,
}: {
	daily: boolean;
	onSlotCount: (value: number) => void;
	onStart: (value: number) => void;
	slotCount: number;
	slots: Slot[];
	startIndex: number;
}) {
	const t = useText(bookingsText);
	const f = useFormat();
	if (slots.length === 0) {
		return <p className="text-muted-foreground text-sm">{t.closed}</p>;
	}
	if (daily) {
		return null;
	}
	const maxCount = Math.max(1, Math.min(MAX_SLOTS, slots.length - startIndex));
	return (
		<>
			<SelectInput
				label={t.startSlot}
				onChange={(event) => onStart(Number(event.target.value))}
				options={slots.map((slot, index) => ({
					label: `${f.time(slot.startsAt)} – ${f.time(slot.endsAt)} · ${slot.free > 0 ? t.free(slot.free) : t.full}`,
					value: String(index),
				}))}
				value={String(startIndex)}
			/>
			<SelectInput
				label={t.slotsCount}
				onChange={(event) => onSlotCount(Number(event.target.value))}
				options={Array.from({ length: maxCount }, (_, index) => ({
					label: String(index + 1),
					value: String(index + 1),
				}))}
				value={String(slotCount)}
			/>
		</>
	);
}

function GuestPricing({
	onChange,
	period,
	spaceId,
	terms,
}: {
	onChange: (terms: GuestTerms) => void;
	period: Period;
	spaceId: string;
	terms: GuestTerms;
}) {
	const t = useText(bookingsText);
	const c = useText(commonText);
	const e = useText(enumText);
	const f = useFormat();
	const session = useAppSession();
	const quote = useQuery({
		queryFn: () =>
			unwrap(
				api.reception["guest-quote"].$get({ query: { spaceId, ...period } })
			),
		queryKey: ["reception", "guest-quote", spaceId, period],
		retry: false,
	});
	const canDiscount = session.has("charge.discount");
	const canPay =
		session.has("payment.record") || session.has("payment.installment");
	const discountDirham = terms.discount ? dinarsToDirhams(terms.discount) : 0;
	const set = (patch: Partial<GuestTerms>) => onChange({ ...terms, ...patch });
	return (
		<div className="space-y-3 border p-3">
			{quote.isError ? (
				<p className="text-amber-700 text-sm dark:text-amber-300">
					{t.quoteMissing}
				</p>
			) : null}
			{quote.data ? (
				<>
					<p className="font-medium text-sm" data-testid="guest-quote">
						{t.price}: {f.money(quote.data.priceDirham)}
					</p>
					<p className="text-sm">
						{t.toPay(
							f.money(Math.max(0, quote.data.priceDirham - discountDirham))
						)}
					</p>
				</>
			) : null}
			{canDiscount ? (
				<div className="grid gap-3 sm:grid-cols-2">
					<TextInput
						label={t.discount}
						min="0"
						onChange={(event) => set({ discount: event.target.value })}
						step="0.001"
						type="number"
						value={terms.discount}
					/>
					<TextInput
						label={t.discountReason}
						minLength={3}
						onChange={(event) => set({ discountReason: event.target.value })}
						required={discountDirham > 0}
						value={terms.discountReason}
					/>
				</div>
			) : null}
			{canPay ? (
				<div className="grid gap-3 sm:grid-cols-3">
					<TextInput
						label={`${t.payNow} (${c.optional})`}
						min="0"
						onChange={(event) => set({ pay: event.target.value })}
						step="0.001"
						type="number"
						value={terms.pay}
					/>
					<SelectInput
						label={t.method}
						onChange={(event) => set({ method: event.target.value as Method })}
						options={[
							{ label: e.method_cash, value: "cash" },
							{ label: e.method_card_terminal, value: "card_terminal" },
							{ label: e.method_bank_transfer, value: "bank_transfer" },
						]}
						value={terms.method}
					/>
					<TextInput
						label={`${t.reference} (${c.optional})`}
						onChange={(event) => set({ reference: event.target.value })}
						value={terms.reference}
					/>
				</div>
			) : null}
		</div>
	);
}

function AvailabilityState({
	query,
	waiting,
}: {
	query: {
		data?: { spaces: unknown[] };
		error: unknown;
		isError: boolean;
		isPending: boolean;
		refetch: () => unknown;
	};
	waiting: boolean;
}) {
	const t = useText(bookingsText);
	if (query.isError) {
		return <ErrorNotice error={query.error} onRetry={() => query.refetch()} />;
	}
	if (waiting && query.isPending) {
		return <LoadingBlock rows={2} />;
	}
	if (query.data && query.data.spaces.length === 0) {
		return <p className="text-muted-foreground text-sm">{t.noSpaces}</p>;
	}
	return null;
}

function PeriodLine({ period, start }: { period: Period; start?: string }) {
	const t = useText(bookingsText);
	const f = useFormat();
	return (
		<p className="text-sm" data-testid="booking-period">
			{"date" in period
				? `${f.date(start)} · ${t.wholeDay}`
				: `${f.dateTime(period.startsAt)} – ${f.time(period.endsAt)}`}
		</p>
	);
}

/** Body for POST /reception/bookings. Members book within their subscription; guests are priced. */
function bookingBody(
	person: Person,
	period: Period,
	spaceId: string,
	terms: GuestTerms
) {
	if (person.kind === "member") {
		return { ...period, spaceId, userId: person.id };
	}
	const discountDirham = terms.discount ? dinarsToDirhams(terms.discount) : 0;
	return {
		...period,
		guestId: person.id,
		spaceId,
		...(discountDirham > 0
			? { discountDirham, discountReason: terms.discountReason || undefined }
			: {}),
		...(terms.pay
			? {
					payment: {
						amountDirham: dinarsToDirhams(terms.pay),
						method: terms.method,
						reference: terms.reference || undefined,
					},
				}
			: {}),
	};
}

/** Reception booking for a member (within their subscription) or a guest (priced by tariff). */
export function NewBooking({ onDone }: { onDone: () => void }) {
	const t = useText(bookingsText);
	const c = useText(commonText);
	const e = useText(enumText);
	const f = useFormat();
	const localName = useLocalName();
	const [person, setPerson] = useState<Person | null>(null);
	const [typeId, setTypeId] = useState("");
	const [date, setDate] = useState(() => f.dayKey(new Date()));
	const [spaceId, setSpaceId] = useState("");
	const [startIndex, setStartIndex] = useState(0);
	const [slotCount, setSlotCount] = useState(1);
	const [terms, setTerms] = useState<GuestTerms>(EMPTY_TERMS);

	const types = useQuery({
		queryFn: () => unwrap(api.spaces.types.$get({ query: {} })),
		queryKey: ["spaces", "types"],
	});
	const daily =
		types.data?.items.find((item) => item.id === typeId)?.bookingMode ===
		"daily";
	const availability = useQuery({
		enabled: Boolean(typeId && date),
		queryFn: () =>
			unwrap(
				api.spaces.availability.$get({ query: { date, spaceTypeId: typeId } })
			),
		queryKey: ["spaces", "availability", date, typeId],
	});
	const spaces = availability.data?.spaces ?? [];
	const space = spaces.find((item) => item.id === spaceId);
	const slots = space?.slots ?? [];
	const period = periodOf(daily, date, slots, startIndex, slotCount);

	const create = useApiMutation({
		invalidate: [["reception"], ["spaces", "availability"]],
		mutationFn: (input: { body: object }) =>
			unwrap(api.reception.bookings.$post({}, json(input.body))),
		onSuccess: onDone,
		successMessage: t.created,
	});

	const ready = Boolean(person && period && spaceId);
	return (
		<form
			className="grid gap-3"
			data-testid="new-booking"
			onSubmit={(event) => {
				event.preventDefault();
				if (person && period && spaceId) {
					create.mutate({ body: bookingBody(person, period, spaceId, terms) });
				}
			}}
		>
			<PersonPicker onChange={setPerson} value={person} />
			{person?.kind === "member" ? <StandingNote userId={person.id} /> : null}
			<div className="grid gap-3 sm:grid-cols-2">
				<SelectInput
					label={t.spaceType}
					onChange={(event) => {
						setTypeId(event.target.value);
						setSpaceId("");
						setStartIndex(0);
					}}
					options={(types.data?.items ?? []).map((item) => ({
						label: `${localName(item)} · ${item.bookingMode === "daily" ? e.mode_daily : e.mode_slot}`,
						value: item.id,
					}))}
					placeholder={t.chooseType}
					required
					value={typeId}
				/>
				<TextInput
					label={t.date}
					onChange={(event) => {
						setDate(event.target.value);
						setStartIndex(0);
					}}
					required
					type="date"
					value={date}
				/>
			</div>
			{types.isError ? (
				<ErrorNotice error={types.error} onRetry={() => types.refetch()} />
			) : null}
			<AvailabilityState query={availability} waiting={Boolean(typeId)} />
			{spaces.length > 0 ? (
				<div className="grid gap-3 sm:grid-cols-3">
					<SelectInput
						label={t.space}
						onChange={(event) => {
							setSpaceId(event.target.value);
							setStartIndex(0);
						}}
						options={spaces.map((item) => ({
							label: `${localName(item)} (${item.code})${daily ? ` · ${t.free(item.slots[0]?.free ?? 0)}` : ""}`,
							value: item.id,
						}))}
						placeholder={t.chooseSpace}
						required
						value={spaceId}
					/>
					{space ? (
						<SlotChooser
							daily={daily}
							onSlotCount={setSlotCount}
							onStart={setStartIndex}
							slotCount={slotCount}
							slots={slots}
							startIndex={startIndex}
						/>
					) : null}
				</div>
			) : null}
			{period ? (
				<PeriodLine period={period} start={slots[startIndex]?.startsAt} />
			) : null}
			{person?.kind === "member" ? (
				<p className="text-muted-foreground text-xs">{t.memberPays}</p>
			) : null}
			{person?.kind === "guest" && period && spaceId ? (
				<GuestPricing
					onChange={setTerms}
					period={period}
					spaceId={spaceId}
					terms={terms}
				/>
			) : null}
			<div className="flex gap-2">
				<Button
					aria-busy={create.isPending}
					disabled={!ready || create.isPending}
					type="submit"
				>
					{create.isPending ? c.loading : t.create}
				</Button>
			</div>
		</form>
	);
}
