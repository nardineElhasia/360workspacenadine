"use client";

/**
 * Interactive cards under 360 Assistant's answers. The model only chooses which card
 * (and which plan or space-type ids); every value shown here comes from the existing
 * APIs with the member's own session, never from the model's text.
 */
import { cn } from "@360workspacenadine/ui/lib/utils";
import { useQuery } from "@tanstack/react-query";
import {
	Banknote,
	CalendarClock,
	CalendarDays,
	Check,
	CreditCard,
	Landmark,
	Sparkles,
	Wallet,
	Wifi,
} from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { useSpaceTypes } from "@/app/(app)/bookings/new-booking";
import { bookingsText } from "@/app/(app)/bookings/text";
import { subscriptionsText } from "@/app/(app)/subscriptions/text";
import { api, unwrap } from "@/lib/api";
import { useFormat } from "@/lib/format";
import { useLocalName, useText } from "@/lib/i18n";
import { enumLabel, enumText } from "@/lib/messages/common";

import { Spinner } from "./step-view";
import { assistantText } from "./text";

const UPCOMING_DAYS = 30;
const MAX_UPCOMING = 4;

export type CardKind =
	| "my_account"
	| "my_bookings"
	| "payment_methods"
	| "plans"
	| "space_types";

export interface AnswerCard {
	highlightId: string | null;
	ids: string[];
	kind: CardKind;
}

function Frame({
	children,
	link,
	title,
	testId,
}: {
	children: ReactNode;
	link?: { href: "/bookings" | "/charges" | "/subscriptions"; label: string };
	testId: string;
	title: string;
}) {
	return (
		<div
			className="motion-safe:fade-in space-y-3 rounded-2xl border bg-card p-3.5 text-sm shadow-xs motion-safe:animate-in"
			data-testid={testId}
		>
			<p className="font-heading font-semibold text-sm">{title}</p>
			{children}
			{link ? (
				<Link
					className="inline-block font-medium text-brand-text text-xs underline-offset-4 hover:underline"
					href={link.href}
				>
					{link.label}
				</Link>
			) : null}
		</div>
	);
}

type Plan = Awaited<ReturnType<typeof fetchPlans>>["items"][number];

const fetchPlans = () => unwrap(api.plans.$get({ query: {} }));

/** One plan: badges, price per billing unit, then what it includes. */
function PlanTile({
	current,
	plan,
	recommended,
}: {
	current: boolean;
	plan: Plan;
	recommended: boolean;
}) {
	const t = useText(assistantText);
	const s = useText(subscriptionsText);
	const e = useText(enumText);
	const f = useFormat();
	const localName = useLocalName();
	return (
		<div
			className={cn(
				"relative flex flex-col gap-2.5 overflow-hidden rounded-xl border bg-background p-3",
				recommended && "col-span-2 border-primary/50 bg-brand-soft/30"
			)}
			data-plan={plan.code}
			data-recommended={recommended || undefined}
		>
			{recommended ? (
				<span aria-hidden className="absolute inset-x-0 top-0 h-1 bg-primary" />
			) : null}
			<div className="flex flex-wrap items-center gap-1.5">
				<p className="me-auto font-heading font-semibold leading-tight">
					{localName(plan)}
				</p>
				{recommended ? (
					<span className="inline-flex items-center gap-1 rounded-full bg-primary px-2 py-0.5 font-medium text-[11px] text-primary-foreground">
						<Sparkles aria-hidden className="size-3" />
						{t.recommended}
					</span>
				) : null}
				{current ? (
					<span className="rounded-full border px-2 py-0.5 font-medium text-[11px] text-muted-foreground">
						{t.currentPlan}
					</span>
				) : null}
			</div>
			<p className="font-heading font-semibold text-xl tabular-nums leading-none">
				{f.money(plan.priceDirham)}
				<span className="mt-1 block font-normal font-sans text-muted-foreground text-xs">
					{s[`perUnit_${plan.billingUnit}`]}
				</span>
			</p>
			<ul
				className={cn(
					"grid gap-1 border-t pt-2.5 text-xs",
					recommended && "sm:grid-cols-2"
				)}
			>
				{plan.credits.length === 0 ? (
					<li className="text-muted-foreground">{s.noCredits}</li>
				) : null}
				{plan.credits.map((credit) => (
					<li className="flex items-start gap-1.5" key={credit.creditType}>
						<Check
							aria-hidden
							className="mt-0.5 size-3.5 shrink-0 text-success"
						/>
						{s.credit(
							f.number(credit.amount),
							enumLabel(e, "credit", credit.creditType)
						)}
					</li>
				))}
				{plan.internetMbps ? (
					<li className="flex items-start gap-1.5">
						<Wifi
							aria-hidden
							className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
						/>
						{s.internet(plan.internetMbps)}
					</li>
				) : null}
			</ul>
		</div>
	);
}

function PlansCard({ card }: { card: AnswerCard }) {
	const t = useText(assistantText);
	const plans = useQuery({ queryFn: fetchPlans, queryKey: ["plans"] });
	const subscriptions = useQuery({
		queryFn: () => unwrap(api.me.subscriptions.$get()),
		queryKey: ["me", "subscriptions"],
	});
	if (!plans.data) {
		return <Spinner />;
	}
	const currentCode = subscriptions.data?.items.find(
		(item) => item.status === "active"
	)?.planSnapshot.code;
	const wanted =
		card.ids.length > 0 ? card.ids : plans.data.items.map((p) => p.id);
	const items = wanted
		.map((id) => plans.data.items.find((plan) => plan.id === id))
		.filter((plan) => plan !== undefined)
		// The recommended plan leads the comparison.
		.sort(
			(a, b) =>
				Number(b.id === card.highlightId) - Number(a.id === card.highlightId)
		);
	if (items.length === 0) {
		return null;
	}
	return (
		<Frame
			link={{ href: "/subscriptions", label: t.viewPlans }}
			testId="assistant-card-plans"
			title={t.plansTitle}
		>
			<div
				className={cn("grid gap-2", items.length > 1 && "grid-cols-2")}
				data-testid="assistant-plan-grid"
			>
				{items.map((plan) => (
					<PlanTile
						current={plan.code === currentCode}
						key={plan.id}
						plan={plan}
						recommended={plan.id === card.highlightId}
					/>
				))}
			</div>
		</Frame>
	);
}

function SpaceTypesCard({ card }: { card: AnswerCard }) {
	const t = useText(assistantText);
	const b = useText(bookingsText);
	const e = useText(enumText);
	const localName = useLocalName();
	const types = useSpaceTypes();
	if (!types.data) {
		return <Spinner />;
	}
	const items = types.data.items.filter(
		(type) => card.ids.length === 0 || card.ids.includes(type.id)
	);
	if (items.length === 0) {
		return null;
	}
	return (
		<Frame testId="assistant-card-space-types" title={t.spacesTitle}>
			<ul className="space-y-2">
				{items.map((type) => (
					<li className="space-y-0.5" data-type={type.code} key={type.id}>
						<p className="font-medium">{localName(type)}</p>
						<p className="text-muted-foreground text-xs">
							{type.bookingMode === "daily"
								? b.modeDaily
								: b.modeSlot(type.slotMinutes ?? 60)}
						</p>
						<p className="text-muted-foreground text-xs">
							{type.consumesCredit
								? b.consumes(enumLabel(e, "credit", type.consumesCredit))
								: t.creditNone}
						</p>
					</li>
				))}
			</ul>
		</Frame>
	);
}

function AccountCard() {
	const t = useText(assistantText);
	const e = useText(enumText);
	const f = useFormat();
	const localName = useLocalName();
	const subscriptions = useQuery({
		queryFn: () => unwrap(api.me.subscriptions.$get()),
		queryKey: ["me", "subscriptions"],
	});
	const charges = useQuery({
		queryFn: () => unwrap(api.me.charges.$get()),
		queryKey: ["me", "charges"],
	});
	if (!(subscriptions.data && charges.data)) {
		return <Spinner />;
	}
	const active = subscriptions.data.items.find(
		(item) => item.status === "active"
	);
	const balances = Object.entries(
		(active?.balances ?? {}) as Record<string, number>
	);
	const { standing } = charges.data;
	return (
		<Frame
			link={{ href: "/charges", label: t.payCharges }}
			testId="assistant-card-account"
			title={t.accountTitle}
		>
			{active ? (
				<div className="space-y-1">
					<p className="font-medium">
						{localName(
							active.planSnapshot as { nameAr?: string; nameEn?: string }
						)}
					</p>
					<p className="text-muted-foreground text-xs">
						{t.endsOn(f.date(active.endsAt))}
					</p>
				</div>
			) : (
				<p className="text-muted-foreground">{t.noSubscription}</p>
			)}
			{balances.length > 0 ? (
				<div className="grid grid-cols-2 gap-2">
					{balances.map(([type, amount]) => (
						<div className="rounded-lg bg-muted px-2.5 py-2" key={type}>
							<p className="text-[11px] text-muted-foreground">
								{enumLabel(e, "credit", type)}
							</p>
							<p className="font-heading font-semibold tabular-nums">
								{f.number(amount)}
							</p>
						</div>
					))}
				</div>
			) : null}
			<p
				className={cn(
					"flex items-center gap-1.5 text-xs",
					standing.outstandingDirham > 0
						? "text-warning"
						: "text-muted-foreground"
				)}
			>
				<Wallet aria-hidden className="size-3.5" />
				{standing.outstandingDirham > 0
					? t.outstanding(f.money(standing.outstandingDirham))
					: t.nothingOwed}
			</p>
		</Frame>
	);
}

function BookingsCard() {
	const t = useText(assistantText);
	const e = useText(enumText);
	const f = useFormat();
	const bookings = useQuery({
		queryFn: () => {
			const from = new Date();
			const to = new Date(from.getTime() + UPCOMING_DAYS * 86_400_000);
			return unwrap(
				api.bookings.$get({
					query: { from: from.toISOString(), to: to.toISOString() },
				})
			);
		},
		queryKey: ["bookings", "assistant-upcoming"],
	});
	if (!bookings.data) {
		return <Spinner />;
	}
	const upcoming = bookings.data.items
		.filter(
			(item) => item.status === "confirmed" || item.status === "checked_in"
		)
		.sort((a, b) => String(a.startsAt).localeCompare(String(b.startsAt)))
		.slice(0, MAX_UPCOMING);
	return (
		<Frame
			link={{ href: "/bookings", label: t.bookedLink }}
			testId="assistant-card-bookings"
			title={t.bookingsTitle}
		>
			{upcoming.length === 0 ? (
				<p className="text-muted-foreground">{t.noUpcoming}</p>
			) : (
				<ul className="space-y-2">
					{upcoming.map((item) => (
						<li className="flex items-start gap-2" key={item.id}>
							<CalendarDays
								aria-hidden
								className="mt-0.5 size-3.5 text-muted-foreground"
							/>
							<div>
								<p className="font-medium">{item.spaceCode}</p>
								<p className="text-muted-foreground text-xs">
									{f.dateTime(item.startsAt)} – {f.time(item.endsAt)} ·{" "}
									{enumLabel(e, "booking", item.status)}
								</p>
							</div>
						</li>
					))}
				</ul>
			)}
		</Frame>
	);
}

const METHOD_ICONS = {
	bank_transfer: Landmark,
	card_terminal: CreditCard,
	cash: Banknote,
} as const;

function PaymentCard() {
	const t = useText(assistantText);
	const e = useText(enumText);
	return (
		<Frame
			link={{ href: "/charges", label: t.payCharges }}
			testId="assistant-card-payment"
			title={t.paymentTitle}
		>
			<ul className="flex flex-wrap gap-2">
				{(Object.keys(METHOD_ICONS) as (keyof typeof METHOD_ICONS)[]).map(
					(method) => {
						const Icon = METHOD_ICONS[method];
						return (
							<li
								className="flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs"
								key={method}
							>
								<Icon aria-hidden className="size-3.5 text-brand-text" />
								{enumLabel(e, "method", method)}
							</li>
						);
					}
				)}
			</ul>
			<p className="flex items-center gap-1.5 text-muted-foreground text-xs">
				<CalendarClock aria-hidden className="size-3.5" />
				{t.payAtReception}
			</p>
		</Frame>
	);
}

/** Renders the cards the model chose, each from live API data. */
export function AnswerCards({ cards }: { cards: AnswerCard[] }) {
	if (cards.length === 0) {
		return null;
	}
	return (
		<div className="space-y-2 ps-9" data-testid="assistant-cards">
			{cards.map((card, index) => {
				const key = `${card.kind}-${index}`;
				switch (card.kind) {
					case "plans":
						return <PlansCard card={card} key={key} />;
					case "space_types":
						return <SpaceTypesCard card={card} key={key} />;
					case "my_account":
						return <AccountCard key={key} />;
					case "my_bookings":
						return <BookingsCard key={key} />;
					default:
						return <PaymentCard key={key} />;
				}
			})}
		</div>
	);
}
