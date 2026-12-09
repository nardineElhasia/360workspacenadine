"use client";

/**
 * Day 11 AI Booking Assistant on /bookings (development only). One AI call turns the
 * member's sentence into a validated BookingDraft; the assistant then summarises what it
 * understood and asks friendly questions, with normal controls fed by the real
 * availability service, for anything missing, unclear or not bookable. No further AI
 * calls are made. When every required answer is valid it fills the existing booking
 * form; the member still reviews and confirms there, and the booking API applies every
 * rule as usual.
 */
import { Button } from "@360workspacenadine/ui/components/button";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
	CheckCircle2,
	MessageCircleQuestion,
	Pencil,
	Sparkles,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";

import {
	Field,
	NativeSelect,
	StatusBadge,
	TextAreaInput,
	TextInput,
} from "@/components/app/ui";
import { ApiError, unwrap } from "@/lib/api";
import { useFormat } from "@/lib/format";
import { useLocalName, useText } from "@/lib/i18n";
import { useErrorText } from "@/lib/query";

import {
	type Answers,
	answersFromDraft,
	type BookingDraft,
	checkDate,
	type DateProblem,
	evaluate,
	type TimeOption,
} from "./ai-assistant-logic";
import { aiAssistantText } from "./ai-assistant-text";
import { fetchAvailability, type SpaceType } from "./new-booking";
import { bookingsText } from "./text";

const ENDPOINT = `${process.env.NEXT_PUBLIC_SERVER_URL}/api/v1/dev/ai/booking-assistant`;
const MIN_SENTENCE = 3;
const GUIDED_AFTER_ERROR = new Set(["AI_NO_OUTPUT", "AI_VALIDATION"]);

/** What the completed answers put into the booking form. */
export interface AssistantSuggestion {
	date?: string;
	endsAt?: string;
	startsAt?: string;
	typeId?: string;
}

type StepKey = "date" | "end" | "space" | "start";

interface Conversation {
	candidates: SpaceType[];
	hint: string | null;
	initial: Answers;
	nothingUnderstood: boolean;
	round: number;
}

function generate(sentence: string) {
	return unwrap<{ draft: BookingDraft }>(
		fetch(ENDPOINT, {
			body: JSON.stringify({ sentence }),
			credentials: "include",
			headers: { "Content-Type": "application/json" },
			method: "POST",
		})
	);
}

export function AiBookingAssistant({
	onApply,
	today,
	types,
}: {
	onApply: (suggestion: AssistantSuggestion) => void;
	today: string;
	types: SpaceType[];
}) {
	const t = useText(aiAssistantText);
	const errorText = useErrorText();
	const [open, setOpen] = useState(false);
	const [sentence, setSentence] = useState("");
	const [conversation, setConversation] = useState<Conversation | null>(null);
	const run = useMutation({
		mutationFn: generate,
		// A draft the guards rejected gives nothing trustworthy: keep the error, and let the
		// member continue with the guided questions from empty answers (no extra AI call).
		onError: (error) => {
			const unusable =
				error instanceof ApiError && GUIDED_AFTER_ERROR.has(error.code);
			setConversation((previous) =>
				unusable
					? {
							candidates: [],
							hint: null,
							initial: {},
							nothingUnderstood: true,
							round: (previous?.round ?? 0) + 1,
						}
					: null
			);
		},
		onSuccess: ({ draft }) => {
			const { answers, candidates } = answersFromDraft(draft, types);
			setConversation((previous) => ({
				candidates,
				hint: draft.spaceHint,
				initial: answers,
				nothingUnderstood: !(
					draft.spaceHint ||
					draft.date ||
					draft.startsAt ||
					draft.endsAt
				),
				round: (previous?.round ?? 0) + 1,
			}));
		},
	});

	if (!open) {
		return (
			<Button
				data-testid="ai-assistant-open"
				onClick={() => setOpen(true)}
				type="button"
				variant="outline"
			>
				<Sparkles aria-hidden className="size-4" />
				{t.open}
			</Button>
		);
	}

	const apiError = run.error instanceof ApiError ? run.error : null;
	const friendly = apiError
		? (t as Record<string, unknown>)[`err${apiError.code}`]
		: undefined;

	return (
		<div
			className="space-y-3 border border-primary/30 bg-primary/5 p-3"
			data-testid="ai-assistant"
		>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<p className="flex items-center gap-2 font-medium text-sm">
					<Sparkles aria-hidden className="size-4 text-primary" />
					{t.open}
					<StatusBadge tone="warning">{t.devBadge}</StatusBadge>
				</p>
				<Button
					onClick={() => setOpen(false)}
					size="sm"
					type="button"
					variant="ghost"
				>
					{t.close}
				</Button>
			</div>
			<form
				className="space-y-2"
				onSubmit={(event) => {
					event.preventDefault();
					run.mutate(sentence.trim());
				}}
			>
				<TextAreaInput
					data-testid="ai-assistant-sentence"
					label={t.sentence}
					maxLength={500}
					minLength={MIN_SENTENCE}
					onChange={(event) => setSentence(event.target.value)}
					placeholder={t.placeholder}
					required
					rows={2}
					value={sentence}
				/>
				<p className="text-muted-foreground text-xs">{t.hint}</p>
				<Button
					aria-busy={run.isPending}
					data-testid="ai-assistant-generate"
					disabled={run.isPending || sentence.trim().length < MIN_SENTENCE}
					size="sm"
					type="submit"
				>
					{run.isPending ? t.generating : t.generate}
				</Button>
			</form>
			{run.isError ? (
				<p
					className="text-destructive text-xs"
					data-code={apiError?.code ?? "UNKNOWN"}
					data-testid="ai-assistant-error"
					role="alert"
				>
					{typeof friendly === "string" ? friendly : errorText(run.error)}
				</p>
			) : null}
			{conversation && !run.isPending ? (
				<Guide
					conversation={conversation}
					key={conversation.round}
					onApply={onApply}
					today={today}
					types={types}
				/>
			) : null}
		</div>
	);
}

/** The guided part: summary, questions and controls, then the hand-off to the form. */
function Guide({
	conversation,
	onApply,
	today,
	types,
}: {
	conversation: Conversation;
	onApply: (suggestion: AssistantSuggestion) => void;
	today: string;
	types: SpaceType[];
}) {
	const t = useText(aiAssistantText);
	const b = useText(bookingsText);
	const f = useFormat();
	const localName = useLocalName();
	const [answers, setAnswers] = useState<Answers>(conversation.initial);
	const [editing, setEditing] = useState<Set<StepKey>>(new Set());
	const [applied, setApplied] = useState("");

	const answer = (step: StepKey, patch: Partial<Answers>) => {
		setAnswers((previous) => ({ ...previous, ...patch }));
		setEditing((previous) => {
			const next = new Set(previous);
			next.delete(step);
			return next;
		});
	};
	const edit = (step: StepKey) =>
		setEditing((previous) => new Set(previous).add(step));

	const type = types.find((item) => item.id === answers.typeId);
	const { last, problem } = checkDate(answers.date, today, type);
	const dateValid = Boolean(answers.date) && problem === null;
	const availability = useQuery({
		enabled: Boolean(type) && dateValid,
		queryFn: () => fetchAvailability(answers.date ?? "", type?.id ?? ""),
		// Same key as the booking form, so the form reuses this answer.
		queryKey: ["bookings", "availability", type?.id, answers.date],
	});
	const {
		complete,
		dateDone,
		dayFull,
		endValid,
		ends,
		range,
		slotType,
		startValid,
		starts,
	} = evaluate(answers, type, dateValid, availability.data);
	const signature = complete
		? [type?.id, answers.date, range?.startsAt, range?.endsAt].join("|")
		: "";

	useEffect(() => {
		if (!signature || signature === applied) {
			return;
		}
		setApplied(signature);
		onApply({
			date: answers.date,
			endsAt: range?.endsAt,
			startsAt: range?.startsAt,
			typeId: answers.typeId,
		});
	}, [signature, applied, onApply, answers.date, answers.typeId, range]);

	const dateNote = dateNoteText(t, b, { dayFull, last, problem, slotType });
	const spaceQuestion = spaceQuestionText(t, conversation);
	const showTimes = slotType && dateDone;
	// A valid day the member gave counts as understood before a space type is chosen; it is
	// checked against that type's availability once there is one.
	const dateAnswered = dateValid && (!type || dateDone);

	return (
		<div className="space-y-3 text-sm" data-testid="ai-assistant-guide">
			<p className="font-medium" data-testid="ai-assistant-intro">
				{conversation.nothingUnderstood ? t.nothingUnderstood : t.understood}
			</p>
			<ul className="space-y-2">
				<Step
					done={Boolean(type) && !editing.has("space")}
					label={t.field_space}
					onEdit={() => edit("space")}
					question={spaceQuestion}
					step="space"
					value={type ? localName(type) : ""}
				>
					<SpaceControl
						candidates={type ? [] : conversation.candidates}
						onChange={(typeId) => answer("space", { typeId })}
						types={types}
						value={answers.typeId}
					/>
				</Step>
				<Step
					done={dateAnswered && !editing.has("date")}
					label={t.field_date}
					note={dateNote}
					onEdit={() => edit("date")}
					pending={dateValid && Boolean(type) && availability.isPending}
					question={t.askDate}
					step="date"
					value={answers.date ? f.date(`${answers.date}T12:00:00Z`) : ""}
				>
					<TextInput
						className="max-w-xs"
						data-testid="ai-answer-date"
						label={t.field_date}
						max={last}
						min={today}
						onChange={(event) =>
							answer("date", { date: event.target.value || undefined })
						}
						type="date"
						value={answers.date ?? ""}
					/>
				</Step>
				{type && !slotType && dateDone ? (
					<Step done label={t.field_startsAt} step="start" value={t.wholeDay} />
				) : null}
				{showTimes ? (
					<TimeSteps
						answer={answer}
						answers={answers}
						edit={edit}
						editing={editing}
						ends={ends}
						endValid={endValid}
						starts={starts}
						startValid={startValid}
					/>
				) : null}
			</ul>
			{complete ? (
				<p
					aria-live="polite"
					className="flex items-start gap-2 border border-primary/40 bg-background p-2"
					data-testid="ai-assistant-complete"
				>
					<CheckCircle2
						aria-hidden
						className="mt-0.5 size-4 shrink-0 text-primary"
					/>
					{t.allSet}
				</p>
			) : (
				<p
					className="text-muted-foreground text-xs"
					data-testid="ai-assistant-pending"
				>
					{t.needMore}
				</p>
			)}
		</div>
	);
}

/** Start and end questions for slot types, fed by the day's real free times. */
function TimeSteps({
	answer,
	answers,
	edit,
	editing,
	endValid,
	ends,
	startValid,
	starts,
}: {
	answer: (step: StepKey, patch: Partial<Answers>) => void;
	answers: Answers;
	edit: (step: StepKey) => void;
	editing: Set<StepKey>;
	endValid: boolean;
	ends: TimeOption[];
	startValid: boolean;
	starts: TimeOption[];
}) {
	const t = useText(aiAssistantText);
	return (
		<>
			<Step
				done={startValid && !editing.has("start")}
				label={t.field_startsAt}
				note={
					answers.startTime && !startValid
						? t.startUnavailable(answers.startTime)
						: null
				}
				onEdit={() => edit("start")}
				question={t.askStart}
				step="start"
				value={answers.startTime ?? ""}
			>
				<TimeSelect
					label={t.field_startsAt}
					onChange={(time) => answer("start", { startTime: time })}
					options={starts}
					placeholder={t.choose}
					testId="ai-answer-start"
					value={startValid ? answers.startTime : undefined}
				/>
			</Step>
			{startValid ? (
				<Step
					done={endValid && !editing.has("end")}
					label={t.field_endsAt}
					note={
						answers.endTime && !endValid ? t.endInvalid(answers.endTime) : null
					}
					onEdit={() => edit("end")}
					question={t.askEnd}
					step="end"
					value={answers.endTime ?? ""}
				>
					<TimeSelect
						label={t.field_endsAt}
						onChange={(time) => answer("end", { endTime: time })}
						options={ends}
						placeholder={t.choose}
						testId="ai-answer-end"
						value={endValid ? answers.endTime : undefined}
					/>
				</Step>
			) : null}
		</>
	);
}

/** Space question control: the tied candidates as choices, or every real space type. */
function SpaceControl({
	candidates,
	onChange,
	types,
	value,
}: {
	candidates: SpaceType[];
	onChange: (typeId: string | undefined) => void;
	types: SpaceType[];
	value?: string;
}) {
	const t = useText(aiAssistantText);
	const localName = useLocalName();
	if (candidates.length > 1) {
		return (
			<div className="flex flex-wrap gap-2">
				{candidates.map((candidate) => (
					<Button
						data-testid="ai-space-choice"
						key={candidate.id}
						onClick={() => onChange(candidate.id)}
						size="sm"
						type="button"
						variant="outline"
					>
						{localName(candidate)}
					</Button>
				))}
			</div>
		);
	}
	return (
		<Field label={t.field_space}>
			{(id) => (
				<NativeSelect
					className="max-w-xs"
					data-testid="ai-answer-space"
					id={id}
					onChange={(event) => onChange(event.target.value || undefined)}
					value={value ?? ""}
				>
					<option value="">{t.choose}</option>
					{types.map((item) => (
						<option key={item.id} value={item.id}>
							{localName(item)}
						</option>
					))}
				</NativeSelect>
			)}
		</Field>
	);
}

function dateNoteText(
	t: (typeof aiAssistantText)["en"],
	b: (typeof bookingsText)["en"],
	{
		dayFull,
		last,
		problem,
		slotType,
	}: {
		dayFull: boolean;
		last: string;
		problem: DateProblem | null;
		slotType: boolean;
	}
): string | null {
	if (problem) {
		return {
			invalid: b.dateInvalid,
			past: b.datePast,
			tooFar: b.dateTooFar(last),
		}[problem];
	}
	if (dayFull) {
		return slotType ? t.noTimes : t.noDailySpace;
	}
	return null;
}

function spaceQuestionText(
	t: (typeof aiAssistantText)["en"],
	{ candidates, hint }: Conversation
) {
	if (hint && candidates.length > 1) {
		return t.spaceAmbiguous(hint);
	}
	if (hint && candidates.length === 0) {
		return t.spaceUnknown(hint);
	}
	return t.askSpace;
}

/** One line of the conversation: a checked answer, or a friendly question with its control. */
function Step({
	children,
	done,
	label,
	note,
	onEdit,
	pending,
	question,
	step,
	value,
}: {
	children?: ReactNode;
	done: boolean;
	label: string;
	note?: string | null;
	onEdit?: () => void;
	pending?: boolean;
	question?: string;
	step: StepKey;
	value: string;
}) {
	const t = useText(aiAssistantText);
	if (pending) {
		return (
			<li className="text-muted-foreground text-xs" data-step={step}>
				{t.checkingTimes}
			</li>
		);
	}
	if (done) {
		return (
			<li
				className="flex items-center gap-2"
				data-state="done"
				data-step={step}
			>
				<CheckCircle2 aria-hidden className="size-4 shrink-0 text-primary" />
				<span className="text-muted-foreground">{label}:</span>
				<span className="font-medium">{value}</span>
				{onEdit ? (
					<Button
						className="ms-auto"
						data-testid={`ai-edit-${step}`}
						onClick={onEdit}
						size="sm"
						type="button"
						variant="ghost"
					>
						<Pencil aria-hidden className="size-3" />
						{t.change}
					</Button>
				) : null}
			</li>
		);
	}
	return (
		<li
			className="space-y-2 border-primary/40 border-s-2 ps-3"
			data-state="ask"
			data-step={step}
		>
			<p className="flex items-start gap-2">
				<MessageCircleQuestion
					aria-hidden
					className="mt-0.5 size-4 shrink-0 text-primary"
				/>
				<span>{note ?? question}</span>
			</p>
			{children}
		</li>
	);
}

function TimeSelect({
	label,
	onChange,
	options,
	placeholder,
	testId,
	value,
}: {
	label: string;
	onChange: (time: string) => void;
	options: { iso: string; time: string }[];
	placeholder: string;
	testId: string;
	value?: string;
}) {
	const f = useFormat();
	return (
		<Field label={label}>
			{(id) => (
				<NativeSelect
					className="max-w-xs"
					data-testid={testId}
					id={id}
					onChange={(event) => onChange(event.target.value)}
					value={value ?? ""}
				>
					<option disabled value="">
						{placeholder}
					</option>
					{options.map((option) => (
						<option key={option.time} value={option.time}>
							{f.time(option.iso)}
						</option>
					))}
				</NativeSelect>
			)}
		</Field>
	);
}
