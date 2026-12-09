"use client";

/**
 * Day 11 AI Booking Assistant on /bookings (development only). Turns one sentence into a
 * validated BookingDraft on the server (Claude Agent SDK) and fills the existing booking
 * form with it. It never books: the member still edits, reviews and confirms through the
 * normal form, and the booking API applies every rule as usual.
 */
import { Button } from "@360workspacenadine/ui/components/button";
import { useMutation } from "@tanstack/react-query";
import { Sparkles } from "lucide-react";
import { useState } from "react";

import { StatusBadge, TextAreaInput } from "@/components/app/ui";
import { ApiError, unwrap } from "@/lib/api";
import { useText } from "@/lib/i18n";
import { useErrorText } from "@/lib/query";

import { aiAssistantText } from "./ai-assistant-text";
import type { SpaceType } from "./new-booking";

const ENDPOINT = `${process.env.NEXT_PUBLIC_SERVER_URL}/api/v1/dev/ai/booking-assistant`;
const WORD = /[\p{L}\p{N}]+/gu;
const MIN_WORD = 3;

type DraftField = "date" | "endsAt" | "space" | "startsAt";

interface BookingDraft {
	date: string | null;
	endsAt: string | null;
	missingFields: DraftField[];
	spaceHint: string | null;
	startsAt: string | null;
}

/** What the draft puts into the booking form. */
export interface AssistantSuggestion {
	date?: string;
	endsAt?: string;
	startsAt?: string;
	typeId?: string;
}

const words = (text: string) =>
	(text.toLocaleLowerCase().match(WORD) ?? []).filter(
		(word) => word.length >= MIN_WORD
	);

/** Best space type for the model's free-text hint (names in both languages and code). */
export function matchSpaceType(
	hint: string | null,
	types: SpaceType[]
): SpaceType | undefined {
	if (!hint) {
		return;
	}
	const wanted = new Set(words(hint));
	let best: { score: number; type: SpaceType } | undefined;
	for (const type of types) {
		const names = words(
			`${type.nameEn} ${type.nameAr} ${type.code.replaceAll("_", " ")}`
		);
		const score = names.filter((word) => wanted.has(word)).length;
		if (score > 0 && (!best || score > best.score)) {
			best = { score, type };
		}
	}
	return best?.type;
}

/** Calendar day of an ISO datetime in the space's timezone (Africa/Tripoli). */
const dayOf = (iso: string) =>
	new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Tripoli" }).format(
		new Date(iso)
	);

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
	types,
}: {
	onApply: (suggestion: AssistantSuggestion) => void;
	types: SpaceType[];
}) {
	const t = useText(aiAssistantText);
	const errorText = useErrorText();
	const [open, setOpen] = useState(false);
	const [sentence, setSentence] = useState("");
	const [result, setResult] = useState<{
		missing: DraftField[];
		unmatchedHint: string | null;
	} | null>(null);
	const run = useMutation({
		mutationFn: generate,
		onSuccess: ({ draft }) => {
			const type = matchSpaceType(draft.spaceHint, types);
			const date =
				draft.date ?? (draft.startsAt ? dayOf(draft.startsAt) : null);
			onApply({
				date: date ?? undefined,
				endsAt: draft.endsAt ?? undefined,
				startsAt: draft.startsAt ?? undefined,
				typeId: type?.id,
			});
			// Daily types need no times; slot types do.
			const needsTimes = (type?.bookingMode ?? "slot") === "slot";
			const missing = draft.missingFields.filter(
				(field) => needsTimes || (field !== "startsAt" && field !== "endsAt")
			);
			if (!(type || missing.includes("space"))) {
				missing.push("space");
			}
			setResult({
				missing,
				unmatchedHint: type ? null : draft.spaceHint,
			});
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
					setResult(null);
					run.mutate(sentence.trim());
				}}
			>
				<TextAreaInput
					data-testid="ai-assistant-sentence"
					label={t.sentence}
					maxLength={500}
					minLength={3}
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
					disabled={run.isPending || sentence.trim().length < 3}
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
			{result ? (
				<div
					aria-live="polite"
					className="space-y-1 text-xs"
					data-testid="ai-assistant-applied"
				>
					<p>{t.applied}</p>
					{result.unmatchedHint ? (
						<p className="text-muted-foreground">
							{t.noSpaceMatch(result.unmatchedHint)}
						</p>
					) : null}
					{result.missing.length > 0 ? (
						<p className="flex flex-wrap items-center gap-1">
							<span className="text-muted-foreground">{t.missing}</span>
							{result.missing.map((field) => (
								<StatusBadge key={field} tone="warning">
									{t[`field_${field}`]}
								</StatusBadge>
							))}
						</p>
					) : null}
				</div>
			) : null}
		</div>
	);
}
