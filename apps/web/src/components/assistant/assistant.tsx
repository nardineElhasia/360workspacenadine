"use client";

/**
 * 360 Assistant: floating conversational booking assistant for subscribers
 * (development only; mounted by the app shell behind a NODE_ENV branch).
 *
 * The model only understands free text (POST /dev/ai/assistant-turn → validated draft and
 * intent). Spaces, availability, credits and charges come from the existing read-only
 * APIs with the member's own session, and the booking is created by the existing
 * `POST /bookings` only after the member presses "Confirm booking". Pickers and cards
 * answer missing details without any AI request.
 */
import { Button } from "@360workspacenadine/ui/components/button";
import { cn } from "@360workspacenadine/ui/lib/utils";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	CalendarClock,
	CalendarPlus,
	ChevronDown,
	CircleCheck,
	Maximize2,
	MessagesSquare,
	Minimize2,
	RotateCcw,
	Scale,
	SendHorizontal,
	Tag,
} from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import {
	type FormEvent,
	type KeyboardEvent,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { toast } from "sonner";

import { lastBookingDate } from "@/app/(app)/bookings/booking-rules";
import {
	BOOKING_KEYS,
	bookingRequestSchema,
	fetchAvailability,
	type SpaceType,
	useSpaceTypes,
} from "@/app/(app)/bookings/new-booking";
import { ApiError, api, json, unwrap } from "@/lib/api";
import { useFormat } from "@/lib/format";
import { useLocale, useLocalName, useText } from "@/lib/i18n";
import { useErrorText } from "@/lib/query";
import { useAppSession } from "@/lib/session";
import { type AnswerCard, AnswerCards } from "./answer-cards";
import { AssistantAvatar } from "./assistant-avatar";
import { clearChat, loadChat, saveChat } from "./chat-store";
import {
	type AvailableSpace,
	type BookingState,
	bookingRequest,
	type Intent,
	nextStep,
	planTurn,
	type Step,
	type TurnDraft,
	toKnown,
} from "./conversation";
import { WELCOME_PHOTO } from "./media";
import {
	DatePicker,
	dayInstant,
	NearbyDays,
	SpaceCards,
	Spinner,
	Summary,
	TimeChips,
	TypeCards,
} from "./step-view";
import { assistantText } from "./text";

const ENDPOINT = `${process.env.NEXT_PUBLIC_SERVER_URL}/api/v1/dev/ai/assistant-turn`;
const MAX_MESSAGE = 500;
const HISTORY = 8;
const TIME_ZONE = "Africa/Tripoli";

interface Message {
	cards?: AnswerCard[];
	id: number;
	recap?: string[];
	role: "assistant" | "member";
	/** Show the suggestion chips under this message while it is the latest. */
	suggest?: boolean;
	text: string;
	tone?: "error" | "success";
}

interface TurnResponse {
	answerStatus: "none" | "ok" | "unverified";
	turn: {
		answer: string | null;
		cards: AnswerCard[];
		draft: TurnDraft;
		intent: Intent;
	};
}

type AssistantText = typeof assistantText.en;

const tripoliToday = () =>
	new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE }).format(new Date());

function requestTurn(body: unknown) {
	return unwrap<TurnResponse>(
		fetch(ENDPOINT, {
			body: JSON.stringify(body),
			credentials: "include",
			headers: { "Content-Type": "application/json" },
			method: "POST",
		})
	);
}

/**
 * The assistant's own words for a turn. An answer the server could not ground in a
 * tool result is never shown: the member gets a plain notice plus the verified cards.
 */
function answerMessage(
	status: TurnResponse["answerStatus"],
	turn: TurnResponse["turn"],
	t: AssistantText
): { cards: AnswerCard[]; role: "assistant"; text: string | null } {
	const { cards } = turn;
	if (status === "unverified") {
		return {
			cards,
			role: "assistant",
			text: cards.length > 0 ? t.answerUnverified : t.answerFailed,
		};
	}
	return {
		cards,
		role: "assistant",
		text: status === "ok" ? turn.answer : null,
	};
}

/** A friendly message for a failed AI turn (the API error never reaches the member raw). */
function turnErrorText(error: unknown, t: AssistantText, fallback: string) {
	if (!(error instanceof ApiError)) {
		return t.error;
	}
	switch (error.code) {
		case "AI_NOT_CONFIGURED":
			return t.errorNotConfigured;
		case "RATE_LIMITED":
			return t.errorLimit;
		case "CONFLICT":
			return t.errorBusy;
		case "AI_TIMEOUT":
			return t.errorTimeout;
		default:
			return error.isNetwork ? fallback : t.error;
	}
}

export function Assistant() {
	const t = useText(assistantText);
	const [open, setOpen] = useState(false);
	// Once opened, the panel stays mounted: minimizing only hides it, so the
	// conversation (and a booking in progress) is kept.
	const [mounted, setMounted] = useState(false);
	const close = useCallback(() => setOpen(false), []);
	const toggle = () => {
		setMounted(true);
		if (!open) {
			// A leftover notification (such as "Signed in") must not sit on the chat header.
			toast.dismiss();
		}
		setOpen((value) => !value);
	};
	return (
		<>
			{mounted ? <ChatPanel onClose={close} open={open} /> : null}
			<button
				aria-expanded={open}
				aria-label={open ? t.minimize : t.open}
				className={cn(
					"fixed end-5 bottom-5 z-40 flex size-14 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg shadow-primary/25 ring-4 ring-background transition-[transform,background-color] duration-200 ease-out-soft hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-ring/60 active:scale-95",
					"motion-safe:fade-in motion-safe:zoom-in-75 motion-safe:animate-in motion-safe:duration-500",
					open && "max-sm:hidden"
				)}
				data-testid="assistant-launcher"
				onClick={toggle}
				title={open ? t.minimize : t.open}
				type="button"
			>
				<span
					className="transition-transform duration-200 ease-out-soft"
					key={open ? "open" : "closed"}
				>
					{open ? (
						<ChevronDown aria-hidden className="size-6" />
					) : (
						<MessagesSquare aria-hidden className="size-6" />
					)}
				</span>
			</button>
		</>
	);
}

/** Branded avatar: the "360" numerals in the heading face on brand red (not a logo). */
function Avatar({ size = "sm" }: { size?: "lg" | "md" | "sm" }) {
	return <AssistantAvatar size={size} />;
}

function stepQuestion(
	step: Step,
	state: BookingState,
	alternatives: boolean,
	t: AssistantText,
	formatDay: (day: string) => string,
	last: string
): string {
	switch (step.kind) {
		case "type":
			if (state.unknownHint) {
				return t.unknownSpace(state.unknownHint);
			}
			return step.ambiguous ? t.ambiguous : t.askType;
		case "date":
			if (step.problem === "past") {
				return t.datePast;
			}
			if (step.problem === "tooFar") {
				return t.dateTooFar(formatDay(last));
			}
			return step.problem === "invalid" ? t.dateInvalid : t.askDate;
		case "loading":
			return "";
		case "dayFull":
			return t.dayFull(formatDay(step.date));
		case "start":
			if (step.unavailable) {
				return `${t.timeUnavailable(step.unavailable)} ${t.askStart}`;
			}
			return alternatives && state.date
				? t.alternativesIntro(formatDay(state.date))
				: t.askStart;
		case "end":
			return step.unavailable
				? `${t.timeUnavailable(step.unavailable)} ${t.askEnd}`
				: t.askEnd;
		case "space":
			return step.options.length > 0 ? t.askSpace : t.noSpaces;
		default:
			return t.summaryReady;
	}
}

function ChatPanel({ onClose, open }: { onClose: () => void; open: boolean }) {
	const session = useAppSession();
	const userId = session.me.id;
	const t = useText(assistantText);
	const f = useFormat();
	const localName = useLocalName();
	const errorText = useErrorText();
	const client = useQueryClient();
	const types = useSpaceTypes();
	const typeList = useMemo(() => types.data?.items ?? [], [types.data]);
	const [today] = useState(tripoliToday);
	const idRef = useRef(0);
	const welcome = useCallback(
		(): Message[] => [{ id: 0, role: "assistant", text: t.welcome }],
		[t.welcome]
	);
	const [stored] = useState(() => loadChat<Message>(userId));
	const [messages, setMessages] = useState<Message[]>(
		() => stored?.messages ?? welcome()
	);
	const [state, setState] = useState<BookingState>(stored?.state ?? {});
	const [alternatives, setAlternatives] = useState(false);
	const [booked, setBooked] = useState(stored?.booked ?? false);
	// The pickers appear only once the member is actually booking, not after a question.
	const [bookingActive, setBookingActive] = useState(
		stored?.bookingActive ?? false
	);
	const [draft, setDraft] = useState("");
	const [expanded, setExpanded] = useState(false);
	const [bookingError, setBookingError] = useState<string | null>(null);
	const endRef = useRef<HTMLDivElement>(null);
	const inputRef = useRef<HTMLTextAreaElement>(null);
	if (idRef.current === 0) {
		idRef.current = Math.max(0, ...messages.map((message) => message.id)) + 1;
	}

	useEffect(() => {
		saveChat(userId, { booked, bookingActive, messages, state });
	}, [userId, booked, bookingActive, messages, state]);

	const type = typeList.find((item) => item.id === state.typeId);
	const availability = useQuery({
		enabled: Boolean(type && state.date),
		queryFn: () => fetchAvailability(state.date ?? "", type?.id ?? ""),
		queryKey: ["bookings", "availability", type?.id, state.date],
		retry: false,
	});
	const step = nextStep({
		availability: availability.data,
		state,
		today,
		types: typeList,
	});
	const formatDay = useCallback((day: string) => f.date(dayInstant(day)), [f]);
	const last = step.kind === "date" ? step.last : "";
	const question = booked
		? ""
		: stepQuestion(step, state, alternatives, t, formatDay, last);

	const say = useCallback((message: Omit<Message, "id">) => {
		const id = idRef.current;
		idRef.current += 1;
		setMessages((list) => [...list, { ...message, id }]);
	}, []);

	const update = useCallback((next: BookingState) => {
		setBookingError(null);
		setAlternatives(false);
		setBooked(false);
		setBookingActive(true);
		setState(next);
	}, []);

	const recapOf = useCallback(
		(next: BookingState) =>
			[
				localName(typeList.find((item) => item.id === next.typeId)) || null,
				next.date ? formatDay(next.date) : null,
				next.startTime && next.endTime
					? `${next.startTime} – ${next.endTime}`
					: (next.startTime ?? null),
			].filter((item): item is string => Boolean(item)),
		[formatDay, localName, typeList]
	);

	const turn = useMutation({
		mutationFn: requestTurn,
		onError: (error) => {
			// Without the model, the pickers are the way forward (no AI request needed).
			setBookingActive(true);
			say({
				role: "assistant",
				text: turnErrorText(error, t, errorText(error)),
				tone: "error",
			});
		},
		onSuccess: ({ answerStatus, turn: result }) => {
			const outcome = planTurn(state, result, typeList);
			const reply = answerMessage(answerStatus, result, t);
			if (outcome.kind === "help") {
				say({ ...reply, suggest: true, text: reply.text ?? t.help });
				return;
			}
			if (reply.text) {
				say({ ...reply, text: reply.text });
			}
			if (outcome.kind === "answer") {
				return;
			}
			update(outcome.state);
			setAlternatives(outcome.kind === "alternatives");
			if (outcome.kind === "cancel") {
				setBookingActive(false);
				say({ role: "assistant", text: t.cancelled });
			} else if (outcome.kind === "confirm") {
				const ready = step.kind === "summary";
				say({
					role: "assistant",
					text: ready ? t.confirmHint : t.confirmNeedsSummary,
				});
			} else if (outcome.kind === "update") {
				const recap = recapOf(outcome.state);
				if (recap.length > 0) {
					say({ recap, role: "assistant", text: t.kept });
				}
			}
		},
	});

	const book = useMutation({
		mutationFn: (body: ReturnType<typeof bookingRequestSchema.parse>) =>
			unwrap(api.bookings.$post({}, json(body))),
		onError: async (error) => {
			setBookingError(errorText(error));
			// The day may have changed under us: refresh what is free.
			await client.invalidateQueries({
				queryKey: ["bookings", "availability"],
			});
		},
		onSuccess: async () => {
			await Promise.all(
				[...BOOKING_KEYS, ["me", "charges"]].map((queryKey) =>
					client.invalidateQueries({ queryKey })
				)
			);
			setBooked(true);
			setBookingActive(false);
			setState({});
			say({ role: "assistant", text: t.booked, tone: "success" });
		},
	});

	const busy = turn.isPending;

	// Auto-scroll to the newest message or question.
	// biome-ignore lint/correctness/useExhaustiveDependencies: re-run whenever the conversation grows.
	useEffect(() => {
		if (!open) {
			return;
		}
		const reduce = window.matchMedia(
			"(prefers-reduced-motion: reduce)"
		).matches;
		const behavior = reduce ? "auto" : "smooth";
		// An answer with cards is long: show its start, not the bottom of the last card.
		// The welcome screen opens at its top.
		if (messages.length === 1) {
			return;
		}
		const latest = messages.at(-1);
		if (!busy && latest?.cards?.length) {
			document
				.querySelector(`[data-message-id="${latest.id}"]`)
				?.scrollIntoView({ behavior, block: "start" });
			return;
		}
		endRef.current?.scrollIntoView({ behavior, block: "end" });
	}, [messages, busy, step.kind, open]);

	useEffect(() => {
		if (!open) {
			return;
		}
		inputRef.current?.focus();
		const onKey = (event: globalThis.KeyboardEvent) => {
			if (event.key === "Escape") {
				onClose();
			}
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [onClose, open]);

	const send = (text: string) => {
		const message = text.trim().slice(0, MAX_MESSAGE);
		if (!message || busy) {
			return;
		}
		const history = [
			...messages.slice(1).map((entry) => ({
				role: entry.role,
				text: [entry.text, ...(entry.recap ?? [])]
					.join(" ")
					.slice(0, MAX_MESSAGE),
			})),
			...(question ? [{ role: "assistant" as const, text: question }] : []),
		].slice(-HISTORY);
		say({ role: "member", text: message });
		setDraft("");
		turn.mutate({ current: toKnown(state, typeList), history, message });
	};

	const submit = (event: FormEvent) => {
		event.preventDefault();
		send(draft);
	};

	const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
		if (
			event.key === "Enter" &&
			!event.shiftKey &&
			!event.nativeEvent.isComposing
		) {
			event.preventDefault();
			send(draft);
		}
	};

	const restart = () => {
		turn.reset();
		book.reset();
		update({});
		setBookingActive(false);
		clearChat(userId);
		setMessages(welcome());
		inputRef.current?.focus();
	};

	// Pickers: answers without any AI request.
	const handlers = {
		onConfirm: () => {
			if (step.kind !== "summary") {
				return;
			}
			const body = bookingRequestSchema.safeParse(bookingRequest(step));
			if (body.success) {
				book.mutate(body.data);
			}
		},
		onDate: (date: string) => {
			say({ role: "member", text: t.pickedDate(formatDay(date)) });
			update({ ...state, date, spaceId: undefined });
		},
		onEdit: () => update({ date: state.date, typeId: state.typeId }),
		onEnd: (time: string) => {
			say({ role: "member", text: t.pickedEnd(time) });
			update({ ...state, endTime: time, spaceId: undefined });
		},
		onSpace: (space: AvailableSpace) => {
			say({ role: "member", text: localName(space) });
			update({ ...state, spaceId: space.id });
		},
		onStart: (time: string) => {
			say({ role: "member", text: t.pickedStart(time) });
			update({
				...state,
				endTime: undefined,
				spaceId: undefined,
				startTime: time,
			});
		},
		onType: (picked: SpaceType) => {
			say({ role: "member", text: localName(picked) });
			const daily = picked.bookingMode === "daily";
			update({
				date: state.date,
				endTime: daily ? undefined : state.endTime,
				startTime: daily ? undefined : state.startTime,
				typeId: picked.id,
			});
		},
	};

	// Starting a booking needs no AI call: the pickers ask for the rest.
	const startBooking = (date?: string) => {
		say({
			role: "member",
			text: date ? t.suggestToday : t.startBookingMessage,
		});
		update(date ? { date } : {});
	};

	const suggestions = useMemo(() => {
		const [first, second] = typeList;
		return [
			t.suggestBalance,
			t.suggestHours,
			first ? t.suggestBook(localName(first)) : null,
			second ? t.suggestLibyan(second.nameAr) : null,
		].filter((item): item is string => Boolean(item));
	}, [typeList, t, localName]);
	const fresh = messages.length === 1;
	const firstName = session.me.name?.split(" ")[0] ?? "";
	const showSuggestions = !(busy || fresh) && messages.at(-1)?.suggest === true;

	return (
		<section
			aria-label={t.assistantName}
			className={cn(
				"fixed inset-0 z-50 flex flex-col overflow-hidden bg-background text-foreground",
				"sm:inset-auto sm:end-5 sm:bottom-24 sm:rounded-3xl sm:border sm:shadow-2xl sm:shadow-black/15 dark:sm:shadow-black/50",
				!open && "hidden",
				expanded
					? "sm:top-20 sm:w-[min(44rem,calc(100vw-2.5rem))]"
					: "sm:h-[min(44rem,calc(100svh-8rem))] sm:w-[26rem]",
				"motion-safe:fade-in motion-safe:slide-in-from-bottom-4 motion-safe:animate-in motion-safe:duration-200"
			)}
			data-testid="assistant-panel"
			role="dialog"
		>
			<header className="flex shrink-0 items-center gap-3 border-b px-4 pt-[env(safe-area-inset-top)]">
				<div className="flex h-16 min-w-0 flex-1 items-center gap-3">
					<span className="relative">
						<Avatar size="md" />
						<span
							aria-hidden
							className="absolute -end-0.5 -bottom-0.5 size-3 rounded-full border-2 border-background bg-success"
						/>
					</span>
					<div className="min-w-0 flex-1">
						<p className="truncate font-heading font-semibold text-sm">
							{t.assistantName}
						</p>
						<p className="truncate text-muted-foreground text-xs">
							{t.devPreview}
						</p>
					</div>
				</div>
				<Button
					aria-label={t.newConversation}
					data-testid="assistant-restart"
					onClick={restart}
					size="icon"
					title={t.newConversation}
					variant="ghost"
				>
					<RotateCcw aria-hidden />
				</Button>
				<Button
					aria-label={t.expand}
					aria-pressed={expanded}
					className="max-sm:hidden"
					onClick={() => setExpanded((value) => !value)}
					size="icon"
					title={t.expand}
					variant="ghost"
				>
					{expanded ? <Minimize2 aria-hidden /> : <Maximize2 aria-hidden />}
				</Button>
				<Button
					aria-label={t.minimize}
					data-testid="assistant-close"
					onClick={onClose}
					size="icon"
					title={t.minimize}
					variant="ghost"
				>
					<ChevronDown aria-hidden />
				</Button>
			</header>

			<div
				aria-live="polite"
				className="flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 py-5 [scrollbar-gutter:stable]"
				data-testid="assistant-log"
				role="log"
			>
				{fresh ? (
					<Welcome
						name={firstName}
						onBook={() => startBooking()}
						onSend={send}
						onToday={() => startBooking(today)}
						secondary={suggestions}
					/>
				) : null}
				{messages.slice(1).map((message, index, list) => (
					<Bubble
						first={list[index - 1]?.role !== message.role}
						key={message.id}
						message={message}
					/>
				))}
				{showSuggestions ? (
					<div
						className="flex flex-wrap gap-2 ps-9"
						data-testid="assistant-help-suggestions"
					>
						{[t.suggestPrices, ...suggestions].map((text) => (
							<button
								className="rounded-full border bg-background px-3 py-1.5 text-start text-sm transition-colors hover:border-primary/40 hover:bg-brand-soft hover:text-brand-text"
								dir="auto"
								key={text}
								onClick={() => send(text)}
								type="button"
							>
								{text}
							</button>
						))}
					</div>
				) : null}
				{busy ? <Typing label={t.thinking} /> : null}
				{busy || booked || !bookingActive ? null : (
					<ActiveStep
						bookingBusy={book.isPending}
						bookingError={bookingError}
						handlers={handlers}
						question={question}
						step={step}
						today={today}
						type={type}
					/>
				)}
				{booked ? (
					<div className="ps-9">
						<Link
							className="font-medium text-brand-text text-sm underline-offset-4 hover:underline"
							href="/bookings"
						>
							{t.bookedLink}
						</Link>
					</div>
				) : null}
				<div ref={endRef} />
			</div>

			<form
				className="shrink-0 bg-background px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
				onSubmit={submit}
			>
				<div className="flex items-end gap-1.5 rounded-2xl border bg-muted/40 p-1.5 transition-[border-color,box-shadow] focus-within:border-foreground/25 focus-within:bg-background focus-within:shadow-sm dark:bg-card">
					<label className="sr-only" htmlFor="assistant-input">
						{t.inputLabel}
					</label>
					<textarea
						className="max-h-32 min-h-10 flex-1 resize-none bg-transparent px-2.5 py-2 text-base outline-none [field-sizing:content] placeholder:text-muted-foreground sm:text-sm"
						data-testid="assistant-input"
						dir="auto"
						id="assistant-input"
						maxLength={MAX_MESSAGE}
						onChange={(event) => setDraft(event.target.value)}
						onKeyDown={onKeyDown}
						placeholder={t.inputPlaceholder}
						ref={inputRef}
						rows={1}
						value={draft}
					/>
					<Button
						aria-label={t.send}
						className="size-10 shrink-0 rounded-xl disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100"
						data-testid="assistant-send"
						disabled={busy || draft.trim().length === 0}
						size="icon"
						type="submit"
					>
						<SendHorizontal aria-hidden className="rtl:-scale-x-100" />
					</Button>
				</div>
			</form>
		</section>
	);
}

const SUGGESTION_CARD =
	"group flex min-h-20 flex-col items-start gap-2 rounded-2xl border bg-card p-3 text-start transition-[border-color,background-color,transform] duration-200 ease-out-soft hover:border-primary/40 hover:bg-brand-soft/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 active:scale-[0.98]";

/**
 * Welcome band: the 360 Space photo when one is provided (`media.ts`), otherwise a
 * branded near-black panel with the orbit motif. Text always sits on a dark surface.
 */
function WelcomeHero({ name }: { name: string }) {
	const t = useText(assistantText);
	const { locale } = useLocale();
	return (
		<div className="relative isolate overflow-hidden rounded-3xl bg-neutral-950 px-5 pt-6 pb-5 text-white dark:border dark:border-white/10">
			{WELCOME_PHOTO ? (
				<>
					<Image
						alt={WELCOME_PHOTO.alt[locale]}
						className="-z-10 object-cover"
						fill
						priority
						sizes="(min-width: 640px) 26rem, 100vw"
						src={WELCOME_PHOTO.src}
					/>
					<span
						aria-hidden
						className="absolute inset-0 -z-10 bg-gradient-to-t from-neutral-950/90 via-neutral-950/50 to-neutral-950/10"
					/>
				</>
			) : (
				<svg
					aria-hidden
					className="absolute -end-20 -bottom-24 -z-10 size-52 text-primary"
					fill="none"
					viewBox="0 0 200 200"
				>
					<circle
						cx="100"
						cy="100"
						opacity="0.85"
						r="70"
						stroke="currentColor"
						strokeDasharray="370 70"
						strokeLinecap="round"
						strokeWidth="12"
					/>
					<circle
						cx="100"
						cy="100"
						opacity="0.35"
						r="96"
						stroke="currentColor"
						strokeWidth="2"
					/>
					<circle cx="162" cy="62" fill="currentColor" r="11" />
				</svg>
			)}
			<div className="relative space-y-3">
				<AssistantAvatar className="ring-4 ring-white/10" size="lg" />
				<div className="space-y-1">
					<p className="font-heading font-semibold text-2xl">
						{t.greeting(name)}
					</p>
					<p className="max-w-56 text-sm text-white/75">{t.greetingSub}</p>
				</div>
			</div>
		</div>
	);
}

/** First screen: a personal greeting and the four most common starts. */
function Welcome({
	name,
	onBook,
	onSend,
	onToday,
	secondary,
}: {
	name: string;
	onBook: () => void;
	onSend: (text: string) => void;
	onToday: () => void;
	secondary: string[];
}) {
	const t = useText(assistantText);
	const cards = [
		{
			hint: t.cardBookHint,
			icon: CalendarPlus,
			label: t.cardBook,
			onClick: onBook,
		},
		{
			hint: t.cardPricesHint,
			icon: Tag,
			label: t.cardPrices,
			onClick: () => onSend(t.suggestPrices),
		},
		{
			hint: t.cardCompareHint,
			icon: Scale,
			label: t.cardCompare,
			onClick: () => onSend(t.suggestCompare),
		},
		{
			hint: t.cardTodayHint,
			icon: CalendarClock,
			label: t.cardToday,
			onClick: onToday,
		},
	];
	return (
		<div
			className="motion-safe:fade-in space-y-5 pt-2 pb-1 motion-safe:animate-in motion-safe:duration-300"
			data-testid="assistant-suggestions"
		>
			<WelcomeHero name={name} />
			<div className="grid grid-cols-2 gap-2">
				{cards.map((card) => (
					<button
						className={SUGGESTION_CARD}
						data-testid="assistant-start-card"
						key={card.label}
						onClick={card.onClick}
						type="button"
					>
						<span className="flex size-8 items-center justify-center rounded-lg bg-brand-soft text-brand-text">
							<card.icon aria-hidden className="size-4" />
						</span>
						<span className="space-y-0.5">
							<span className="block font-medium text-sm">{card.label}</span>
							<span className="block text-muted-foreground text-xs leading-snug">
								{card.hint}
							</span>
						</span>
					</button>
				))}
			</div>
			<div className="space-y-2">
				<p className="text-muted-foreground text-xs">{t.moreQuestions}</p>
				<div className="flex flex-wrap gap-2">
					{secondary.map((text) => (
						<button
							className="rounded-full border bg-background px-3 py-1.5 text-start text-sm transition-colors hover:border-primary/40 hover:bg-brand-soft hover:text-brand-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
							dir="auto"
							key={text}
							onClick={() => onSend(text)}
							type="button"
						>
							{text}
						</button>
					))}
				</div>
			</div>
		</div>
	);
}

function Bubble({ first, message }: { first: boolean; message: Message }) {
	if (message.role === "member") {
		return (
			<div className={cn("flex justify-end", first && "pt-2")}>
				<p
					className="motion-safe:fade-in motion-safe:slide-in-from-bottom-1 max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-se-md bg-brand-soft px-3.5 py-2 text-foreground text-sm leading-relaxed motion-safe:animate-in"
					data-role="member"
					dir="auto"
				>
					{message.text}
				</p>
			</div>
		);
	}
	return (
		<div
			className={cn("scroll-mt-3 space-y-2", first && "pt-2")}
			data-message-id={message.id}
		>
			<div className="flex items-start gap-2">
				{first ? <Avatar /> : <span aria-hidden className="w-7 shrink-0" />}
				<div
					className={cn(
						"motion-safe:fade-in motion-safe:slide-in-from-bottom-1 max-w-[85%] space-y-2 rounded-2xl px-3.5 py-2 text-sm leading-relaxed motion-safe:animate-in",
						first && "rounded-ss-md",
						message.tone === "error" &&
							"border border-primary/25 bg-brand-soft text-brand-text",
						message.tone === "success" && "bg-success/10 text-success",
						message.tone ? "" : "bg-muted"
					)}
					data-role="assistant"
					data-tone={message.tone}
					role={message.tone === "error" ? "alert" : undefined}
				>
					<p className="flex items-start gap-1.5">
						{message.tone === "success" ? (
							<CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0" />
						) : null}
						<span className="whitespace-pre-wrap" dir="auto">
							{message.text}
						</span>
					</p>
					{message.recap ? (
						<ul
							className="flex flex-wrap gap-1.5"
							data-testid="assistant-recap"
						>
							{message.recap.map((item) => (
								<li
									className="flex items-center gap-1 rounded-full bg-background px-2 py-0.5 text-xs"
									dir="auto"
									key={item}
								>
									<CircleCheck aria-hidden className="size-3 text-success" />
									{item}
								</li>
							))}
						</ul>
					) : null}
				</div>
			</div>
			{message.cards ? <AnswerCards cards={message.cards} /> : null}
		</div>
	);
}

function Typing({ label }: { label: string }) {
	return (
		<div className="flex items-start gap-2 pt-2" data-testid="assistant-typing">
			<Avatar />
			<div className="motion-safe:fade-in flex items-center gap-1 rounded-2xl rounded-ss-md bg-muted px-3.5 py-3 motion-safe:animate-in">
				<span className="sr-only">{label}</span>
				{[0, 150, 300].map((delay) => (
					<span
						aria-hidden
						className="size-1.5 rounded-full bg-muted-foreground/70 motion-safe:animate-bounce"
						key={delay}
						style={{ animationDelay: `${delay}ms` }}
					/>
				))}
			</div>
		</div>
	);
}

function ActiveStep({
	bookingBusy,
	bookingError,
	handlers,
	question,
	step,
	today,
	type,
}: {
	bookingBusy: boolean;
	bookingError: string | null;
	handlers: {
		onConfirm: () => void;
		onDate: (date: string) => void;
		onEdit: () => void;
		onEnd: (time: string) => void;
		onSpace: (space: AvailableSpace) => void;
		onStart: (time: string) => void;
		onType: (type: SpaceType) => void;
	};
	question: string;
	step: Step;
	today: string;
	type: SpaceType | undefined;
}) {
	const t = useText(assistantText);
	let control: React.ReactNode = null;
	switch (step.kind) {
		case "type":
			control = <TypeCards onType={handlers.onType} options={step.options} />;
			break;
		case "date":
			control = (
				<DatePicker last={step.last} onDate={handlers.onDate} today={today} />
			);
			break;
		case "loading":
			control = <Spinner />;
			break;
		case "dayFull":
			control = type ? (
				<NearbyDays
					date={step.date}
					last={lastBookingDate(today, type.maxAdvanceDays ?? 14)}
					onDate={handlers.onDate}
					type={type}
				/>
			) : null;
			break;
		case "start":
			control = (
				<TimeChips
					kind="start"
					onPick={handlers.onStart}
					options={step.options}
				/>
			);
			break;
		case "end":
			control = (
				<TimeChips kind="end" onPick={handlers.onEnd} options={step.options} />
			);
			break;
		case "space":
			control =
				step.options.length > 0 ? (
					<SpaceCards
						onSpace={handlers.onSpace}
						options={step.options}
						type={type}
					/>
				) : (
					<Button onClick={handlers.onEdit} size="sm" variant="outline">
						{t.edit}
					</Button>
				);
			break;
		default:
			control = (
				<Summary
					busy={bookingBusy}
					error={bookingError}
					onConfirm={handlers.onConfirm}
					onEdit={handlers.onEdit}
					step={step}
				/>
			);
	}
	return (
		<div
			className="space-y-3"
			data-step={step.kind}
			data-testid="assistant-step"
		>
			{question ? (
				<div className="flex items-start gap-2 pt-2">
					<Avatar />
					<p className="motion-safe:fade-in max-w-[85%] rounded-2xl rounded-ss-md bg-muted px-3.5 py-2 text-sm leading-relaxed motion-safe:animate-in">
						{question}
					</p>
				</div>
			) : null}
			<div className="ps-9">{control}</div>
		</div>
	);
}
