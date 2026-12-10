"use client";

import { Button } from "@360workspacenadine/ui/components/button";
import { useMutation } from "@tanstack/react-query";
import { AlertCircle, CheckCircle2, Sparkles } from "lucide-react";
import { type FormEvent, useState } from "react";

import {
	LoadingBlock,
	PageHeader,
	Section,
	SelectInput,
	StatusBadge,
	TextAreaInput,
} from "@/components/app/ui";
import { ApiError, unwrap } from "@/lib/api";
import { useFormat } from "@/lib/format";
import { useText } from "@/lib/i18n";

import { aiBookingText } from "./text";

const ENDPOINT = `${process.env.NEXT_PUBLIC_SERVER_URL}/api/v1/dev/ai/booking-draft`;
const FIELDS = ["space", "date", "startsAt", "endsAt"] as const;
const TIMEOUTS = ["60000", "10000", "1000"] as const;

interface Draft {
	date: string | null;
	endsAt: string | null;
	missingFields: (typeof FIELDS)[number][];
	spaceHint: string | null;
	startsAt: string | null;
}

interface DraftResult {
	costUsd: number;
	draft: Draft;
	durationMs: number;
	raw: unknown;
	today: string;
}

interface ErrorDetails {
	durationMs?: number;
	issues?: { message: string; path: string }[];
	kind?: string;
}

type ErrorKey = `err${string}`;

function generate(input: {
	schema: "strict" | "loose";
	sentence: string;
	timeoutMs: number;
}) {
	return unwrap<DraftResult>(
		fetch(ENDPOINT, {
			body: JSON.stringify(input),
			credentials: "include",
			headers: { "Content-Type": "application/json" },
			method: "POST",
		})
	);
}

function DraftView({ result }: { result: DraftResult }) {
	const t = useText(aiBookingText);
	const f = useFormat();
	const { draft } = result;
	const rows: [string, string | null][] = [
		[t.space, draft.spaceHint],
		[t.date, draft.date],
		[t.startsAt, draft.startsAt ? f.dateTime(draft.startsAt) : null],
		[t.endsAt, draft.endsAt ? f.dateTime(draft.endsAt) : null],
	];
	return (
		<div className="grid gap-4 lg:grid-cols-2" data-state="draft">
			<Section
				actions={
					<StatusBadge tone="success">
						<CheckCircle2 aria-hidden className="size-3" />
						{t.valid}
					</StatusBadge>
				}
				description={`${t.duration}: ${(result.durationMs / 1000).toFixed(1)} s · ${t.cost}: $${result.costUsd.toFixed(4)}`}
				title={t.draftTitle}
			>
				<dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
					{rows.map(([label, value]) => (
						<div className="contents" key={label}>
							<dt className="text-muted-foreground">{label}</dt>
							<dd className="font-medium" data-empty={value === null}>
								{value ?? (
									<span className="text-muted-foreground">{t.notProvided}</span>
								)}
							</dd>
						</div>
					))}
				</dl>
				<div className="mt-4 space-y-1" data-testid="missing-fields">
					<p className="font-medium text-sm">{t.missing}</p>
					{draft.missingFields.length === 0 ? (
						<p className="text-muted-foreground text-sm">{t.noMissing}</p>
					) : (
						<div className="flex flex-wrap gap-1">
							{draft.missingFields.map((field) => (
								<StatusBadge key={field} tone="warning">
									{t[`field_${field}`]}
								</StatusBadge>
							))}
						</div>
					)}
				</div>
			</Section>
			<Section title={t.jsonTitle}>
				<pre
					className="overflow-x-auto bg-muted p-3 text-xs"
					data-testid="draft-json"
					dir="ltr"
				>
					{JSON.stringify(result.draft, null, 2)}
				</pre>
			</Section>
		</div>
	);
}

function ErrorView({ error }: { error: unknown }) {
	const t = useText(aiBookingText);
	const apiError = error instanceof ApiError ? error : null;
	const details = (apiError?.details ?? {}) as ErrorDetails;
	const key = `err${apiError?.code ?? ""}` as ErrorKey;
	const friendly = key in t ? (t[key as keyof typeof t] as string) : undefined;
	return (
		<div
			className="space-y-2 border border-destructive/40 bg-destructive/5 p-3 text-sm"
			data-code={apiError?.code ?? "UNKNOWN"}
			data-state="error"
			role="alert"
		>
			<div className="flex items-start gap-2">
				<AlertCircle aria-hidden className="mt-0.5 size-4 text-destructive" />
				<div className="min-w-0 flex-1">
					<p className="font-medium">
						{t.errorTitle} · {apiError?.code ?? "ERROR"}
					</p>
					{friendly ? <p>{friendly}</p> : null}
					<p className="text-muted-foreground" dir="ltr">
						{apiError?.message ?? String(error)}
					</p>
				</div>
			</div>
			{details.issues?.length ? (
				<div className="space-y-1">
					<p className="font-medium">{t.issues}</p>
					<ul
						className="list-disc ps-5"
						data-testid="validation-issues"
						dir="ltr"
					>
						{details.issues.map((issue) => (
							<li key={`${issue.path}:${issue.message}`}>
								<code>{issue.path || "(root)"}</code>: {issue.message}
							</li>
						))}
					</ul>
				</div>
			) : null}
		</div>
	);
}

const EXAMPLE_LABEL_MAX = 40;
const shorten = (text: string): string =>
	text.length > EXAMPLE_LABEL_MAX
		? `${text.slice(0, EXAMPLE_LABEL_MAX)}…`
		: text;

export function AiBookingPlayground() {
	const t = useText(aiBookingText);
	const [sentence, setSentence] = useState(t.examples[0] ?? "");
	const [timeoutMs, setTimeoutMs] =
		useState<(typeof TIMEOUTS)[number]>("60000");
	const [schema, setSchema] = useState<"strict" | "loose">("strict");
	const run = useMutation({ mutationFn: generate });

	const submit = (event: FormEvent) => {
		event.preventDefault();
		run.mutate({ schema, sentence, timeoutMs: Number(timeoutMs) });
	};

	return (
		<div>
			<PageHeader
				actions={<StatusBadge tone="info">{t.devBadge}</StatusBadge>}
				description={t.description}
				title={t.title}
			/>
			<Section>
				<form className="grid gap-3" onSubmit={submit}>
					<TextAreaInput
						data-testid="ai-sentence"
						label={t.sentence}
						maxLength={500}
						minLength={3}
						onChange={(event) => setSentence(event.target.value)}
						placeholder={t.sentencePlaceholder}
						required
						rows={3}
						value={sentence}
					/>
					<div className="flex flex-wrap items-center gap-2 text-xs">
						<span className="text-muted-foreground">{t.exampleLabel}:</span>
						{t.examples.map((example) => (
							<Button
								key={example}
								onClick={() => setSentence(example)}
								size="sm"
								type="button"
								variant="outline"
							>
								{shorten(example)}
							</Button>
						))}
					</div>
					<div className="grid gap-3 sm:grid-cols-2">
						<SelectInput
							data-testid="ai-timeout"
							hint={t.timeoutHint}
							label={t.timeout}
							onChange={(event) =>
								setTimeoutMs(event.target.value as (typeof TIMEOUTS)[number])
							}
							options={TIMEOUTS.map((value) => ({
								label: `${Number(value) / 1000} s`,
								value,
							}))}
							value={timeoutMs}
						/>
						<SelectInput
							data-testid="ai-schema"
							label={t.schema}
							onChange={(event) =>
								setSchema(event.target.value as "strict" | "loose")
							}
							options={[
								{ label: t.schemaStrict, value: "strict" },
								{ label: t.schemaLoose, value: "loose" },
							]}
							value={schema}
						/>
					</div>
					<div>
						<Button
							aria-busy={run.isPending}
							data-testid="ai-generate"
							disabled={run.isPending}
							type="submit"
						>
							<Sparkles aria-hidden />
							{run.isPending ? t.generating : t.generate}
						</Button>
					</div>
				</form>
			</Section>
			<div aria-live="polite" className="mt-4">
				{run.isPending ? <LoadingBlock rows={4} /> : null}
				{run.isError ? <ErrorView error={run.error} /> : null}
				{run.isSuccess ? <DraftView result={run.data} /> : null}
			</div>
		</div>
	);
}
