"use client";

import {
	isLibyanPhone,
	isValidPersonName,
	NAME_MESSAGE,
	PHONE_MESSAGE,
} from "@360workspacenadine/auth/validation";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
	AlertDialogTrigger,
} from "@360workspacenadine/ui/components/alert-dialog";
import { Badge } from "@360workspacenadine/ui/components/badge";
import { Button } from "@360workspacenadine/ui/components/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@360workspacenadine/ui/components/card";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "@360workspacenadine/ui/components/dialog";
import { Input } from "@360workspacenadine/ui/components/input";
import { Label } from "@360workspacenadine/ui/components/label";
import { Skeleton } from "@360workspacenadine/ui/components/skeleton";
import { cn } from "@360workspacenadine/ui/lib/utils";
import {
	AlertCircle,
	Inbox,
	type LucideIcon,
	RefreshCw,
	WifiOff,
} from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import {
	type ComponentProps,
	type FormEvent,
	type ReactNode,
	useCallback,
	useId,
	useState,
} from "react";

import { useText } from "@/lib/i18n";
import { commonText } from "@/lib/messages/common";
import { validationText } from "@/lib/messages/validation";
import { useErrorText } from "@/lib/query";
import { useOnline } from "@/lib/use-online";

export function PageHeader({
	actions,
	description,
	title,
}: {
	actions?: ReactNode;
	description?: ReactNode;
	title: ReactNode;
}) {
	return (
		<div className="mb-6 flex flex-wrap items-end justify-between gap-4">
			<div className="min-w-0">
				<h1 className="font-heading font-semibold text-2xl tracking-tight sm:text-[1.75rem]">
					{title}
				</h1>
				{description ? (
					<p className="mt-1.5 max-w-2xl text-muted-foreground text-sm">
						{description}
					</p>
				) : null}
			</div>
			{actions ? (
				<div className="flex flex-wrap items-center gap-2">{actions}</div>
			) : null}
		</div>
	);
}

export function Section({
	actions,
	children,
	className,
	description,
	title,
}: {
	actions?: ReactNode;
	children: ReactNode;
	className?: string;
	description?: ReactNode;
	title?: ReactNode;
}) {
	return (
		<Card className={cn("mb-4", className)}>
			{title || actions ? (
				<CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
					<div>
						{title ? <CardTitle>{title}</CardTitle> : null}
						{description ? (
							<CardDescription>{description}</CardDescription>
						) : null}
					</div>
					{actions ? (
						<div className="flex flex-wrap gap-2">{actions}</div>
					) : null}
				</CardHeader>
			) : null}
			<CardContent>{children}</CardContent>
		</Card>
	);
}

export function StatCard({
	hint,
	icon: Icon,
	label,
	tone,
	value,
}: {
	hint?: ReactNode;
	/** Optional Lucide icon shown beside the label. */
	icon?: LucideIcon;
	label: ReactNode;
	tone?: "warning" | "danger";
	value: ReactNode;
}) {
	return (
		<Card
			className={cn(
				"gap-3",
				tone === "danger" && "border-destructive/40",
				tone === "warning" && "border-warning/40"
			)}
			data-tone={tone}
		>
			<CardContent className="space-y-2">
				<div className="flex items-center justify-between gap-2">
					<p className="font-medium text-muted-foreground text-xs">{label}</p>
					{Icon ? (
						<span
							className={cn(
								"inline-flex size-8 items-center justify-center rounded-lg bg-muted text-foreground",
								tone === "danger" && "bg-brand-soft text-brand-text",
								tone === "warning" && "bg-warning/10 text-warning"
							)}
						>
							<Icon aria-hidden className="size-4" />
						</span>
					) : null}
				</div>
				<p
					className="font-heading font-semibold text-2xl tabular-nums tracking-tight"
					data-stat
				>
					{value}
				</p>
				{hint ? <p className="text-muted-foreground text-xs">{hint}</p> : null}
			</CardContent>
		</Card>
	);
}

export function ErrorNotice({
	error,
	onRetry,
}: {
	error: unknown;
	onRetry?: () => void;
}) {
	const t = useText(commonText);
	const errorText = useErrorText();
	return (
		<div
			className="flex flex-wrap items-center gap-3 rounded-xl border border-destructive/30 bg-brand-soft p-4 text-sm"
			data-state="error"
			role="alert"
		>
			<AlertCircle aria-hidden className="size-4 text-destructive" />
			<div className="min-w-0 flex-1">
				<p className="font-medium">{t.errorTitle}</p>
				<p className="text-muted-foreground">{errorText(error)}</p>
			</div>
			{onRetry ? (
				<Button onClick={onRetry} size="sm" variant="outline">
					<RefreshCw aria-hidden />
					{t.retry}
				</Button>
			) : null}
		</div>
	);
}

export function EmptyNotice({ children }: { children?: ReactNode }) {
	const t = useText(commonText);
	return (
		<div
			className="flex flex-col items-center gap-3 rounded-xl border border-dashed p-8 text-center text-muted-foreground text-sm"
			data-state="empty"
		>
			<span className="inline-flex size-10 items-center justify-center rounded-full bg-muted">
				<Inbox aria-hidden className="size-5" />
			</span>
			<p>{children ?? t.emptyDefault}</p>
		</div>
	);
}

export function LoadingBlock({ rows = 3 }: { rows?: number }) {
	const t = useText(commonText);
	return (
		<div aria-busy="true" className="space-y-2" data-state="loading">
			<span className="sr-only">{t.loading}</span>
			{Array.from({ length: rows }, (_, index) => `row-${index}`).map((key) => (
				<Skeleton className="h-10 w-full rounded-lg" key={key} />
			))}
		</div>
	);
}

export function OfflineNotice() {
	const t = useText(commonText);
	return (
		<div
			className="flex items-center gap-2 rounded-xl border border-warning/30 bg-warning/10 p-3 text-sm"
			data-state="offline"
			role="status"
		>
			<WifiOff aria-hidden className="size-4" />
			{t.offline}
		</div>
	);
}

/** The parts of a TanStack query result that {@link QueryView} needs (plain or infinite). */
export interface QueryLike<T> {
	data: T | undefined;
	error: unknown;
	isError: boolean;
	refetch: () => unknown;
}

/**
 * Renders a query's loading, error (with retry), offline, empty and success states.
 * Cached data stays visible while offline or refetching.
 */
export function QueryView<T>({
	children,
	empty,
	isEmpty,
	query,
	rows,
}: {
	children: (data: T) => ReactNode;
	empty?: ReactNode;
	isEmpty?: (data: T) => boolean;
	query: QueryLike<T>;
	rows?: number;
}) {
	const online = useOnline();
	if (query.data === undefined) {
		if (query.isError) {
			return (
				<ErrorNotice error={query.error} onRetry={() => query.refetch()} />
			);
		}
		if (!online) {
			return <OfflineNotice />;
		}
		return <LoadingBlock rows={rows} />;
	}
	if (isEmpty?.(query.data)) {
		return <EmptyNotice>{empty}</EmptyNotice>;
	}
	return (
		<>
			{query.isError ? (
				<ErrorNotice error={query.error} onRetry={() => query.refetch()} />
			) : null}
			{children(query.data)}
		</>
	);
}

type Tone = "neutral" | "success" | "warning" | "danger" | "info";

const toneClass: Record<Tone, string> = {
	danger: "bg-brand-soft text-brand-text",
	info: "bg-info/10 text-info",
	neutral: "bg-muted text-muted-foreground",
	success: "bg-success/10 text-success",
	warning: "bg-warning/10 text-warning",
};

export function StatusBadge({
	children,
	tone = "neutral",
}: {
	children: ReactNode;
	tone?: Tone;
}) {
	return (
		<Badge className={toneClass[tone]} data-tone={tone} variant="secondary">
			{children}
		</Badge>
	);
}

export function Field({
	children,
	error,
	hint,
	label,
}: {
	children: (id: string) => ReactNode;
	/** Field error, shown under the control and announced. */
	error?: ReactNode;
	hint?: ReactNode;
	label: ReactNode;
}) {
	const id = useId();
	return (
		<div className="space-y-1.5">
			<Label htmlFor={id}>{label}</Label>
			{children(id)}
			{hint ? <p className="text-muted-foreground text-xs">{hint}</p> : null}
			{error ? (
				<p
					className="text-destructive text-xs"
					data-field-error
					id={`${id}-error`}
					role="alert"
				>
					{error}
				</p>
			) : null}
		</div>
	);
}

/** Labelled input; extra props go to the input (name, type, required, min, defaultValue…). */
export function TextInput({
	error,
	hint,
	label,
	...props
}: ComponentProps<typeof Input> & {
	error?: ReactNode;
	hint?: ReactNode;
	label: ReactNode;
}) {
	return (
		<Field error={error} hint={hint} label={label}>
			{(id) => (
				<Input
					aria-describedby={error ? `${id}-error` : undefined}
					aria-invalid={error ? true : undefined}
					id={id}
					{...props}
				/>
			)}
		</Field>
	);
}

type RuleInputProps = Omit<ComponentProps<typeof Input>, "type"> & {
	hint?: ReactNode;
	label: ReactNode;
};

/** Browser-side check before submit; the server applies the same rule. */
const ruleCheck =
	(isValid: (value: string) => boolean, message: string) =>
	(event: FormEvent<HTMLInputElement>) => {
		const input = event.currentTarget;
		const value = input.value.trim();
		input.setCustomValidity(value === "" || isValid(value) ? "" : message);
	};

/** Libyan mobile (091–095): local or international form, stored as +2189XXXXXXXX. */
export function PhoneInput({ hint, ...props }: RuleInputProps) {
	const rules = useText(validationText);
	return (
		<TextInput
			autoComplete="tel"
			dir="ltr"
			hint={hint ?? rules.phoneHint}
			inputMode="tel"
			maxLength={40}
			onInput={ruleCheck(isLibyanPhone, rules[PHONE_MESSAGE])}
			placeholder="09XXXXXXXX"
			type="tel"
			{...props}
		/>
	);
}

/** A person's name: letters (Arabic or Latin), spaces, dots, hyphens, apostrophes. */
export function PersonNameInput(props: RuleInputProps) {
	const rules = useText(validationText);
	return (
		<TextInput
			autoComplete="name"
			maxLength={120}
			minLength={2}
			onInput={ruleCheck(isValidPersonName, rules[NAME_MESSAGE])}
			{...props}
		/>
	);
}

const selectClass =
	"h-10 w-full min-w-0 rounded-lg border border-input bg-background px-3 text-sm outline-none transition-[border-color,box-shadow] duration-150 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/20 disabled:opacity-50 dark:bg-card";

export function NativeSelect({
	className,
	...props
}: ComponentProps<"select">) {
	return <select className={cn(selectClass, className)} {...props} />;
}

export function SelectInput({
	hint,
	label,
	options,
	placeholder,
	...props
}: ComponentProps<"select"> & {
	hint?: ReactNode;
	label: ReactNode;
	options: readonly { label: string; value: string }[];
	placeholder?: string;
}) {
	return (
		<Field hint={hint} label={label}>
			{(id) => (
				<NativeSelect id={id} {...props}>
					{placeholder === undefined ? null : (
						<option value="">{placeholder}</option>
					)}
					{options.map((option) => (
						<option key={option.value} value={option.value}>
							{option.label}
						</option>
					))}
				</NativeSelect>
			)}
		</Field>
	);
}

export function TextAreaInput({
	label,
	...props
}: ComponentProps<"textarea"> & { label: ReactNode }) {
	return (
		<Field label={label}>
			{(id) => (
				<textarea
					className={cn(selectClass, "h-auto min-h-16 py-1.5")}
					id={id}
					{...props}
				/>
			)}
		</Field>
	);
}

/** Collects a form's named fields as strings (empty fields omitted). */
export function formValues(form: HTMLFormElement): Record<string, string> {
	const values: Record<string, string> = {};
	for (const [key, value] of new FormData(form)) {
		if (typeof value === "string" && value.trim() !== "") {
			values[key] = value.trim();
		}
	}
	return values;
}

/**
 * Button that opens a form dialog. `onSubmit` receives the form values; the dialog closes
 * only when it resolves, so a failed request keeps what was typed for a retry.
 */
export function FormDialog({
	children,
	description,
	onSubmit,
	submitLabel,
	title,
	trigger,
	triggerVariant = "default",
	triggerSize = "default",
	wide,
}: {
	children: ReactNode;
	description?: ReactNode;
	onSubmit: (values: Record<string, string>) => Promise<unknown>;
	submitLabel?: ReactNode;
	title: ReactNode;
	trigger: ReactNode;
	triggerSize?: ComponentProps<typeof Button>["size"];
	triggerVariant?: ComponentProps<typeof Button>["variant"];
	wide?: boolean;
}) {
	const t = useText(commonText);
	const [open, setOpen] = useState(false);
	const [pending, setPending] = useState(false);
	const handleSubmit = useCallback(
		async (event: FormEvent<HTMLFormElement>) => {
			event.preventDefault();
			if (pending) {
				return;
			}
			setPending(true);
			try {
				await onSubmit(formValues(event.currentTarget));
				setOpen(false);
			} catch {
				// The mutation already showed the error; keep the dialog open for a retry.
			} finally {
				setPending(false);
			}
		},
		[onSubmit, pending]
	);
	return (
		<Dialog onOpenChange={setOpen} open={open}>
			<DialogTrigger
				render={<Button size={triggerSize} variant={triggerVariant} />}
			>
				{trigger}
			</DialogTrigger>
			<DialogContent className={cn(wide && "sm:max-w-xl")}>
				<form className="grid gap-3" onSubmit={handleSubmit}>
					<DialogHeader>
						<DialogTitle>{title}</DialogTitle>
						{description ? (
							<DialogDescription>{description}</DialogDescription>
						) : null}
					</DialogHeader>
					<div className="grid max-h-[60vh] gap-3 overflow-y-auto p-0.5">
						{children}
					</div>
					<DialogFooter>
						<Button aria-busy={pending} disabled={pending} type="submit">
							{pending ? t.loading : (submitLabel ?? t.save)}
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}

/** Button with a confirmation step for consequential actions. */
export function ConfirmButton({
	body,
	disabled,
	label,
	onConfirm,
	size = "sm",
	title,
	variant = "outline",
}: {
	body?: ReactNode;
	disabled?: boolean;
	label: ReactNode;
	onConfirm: () => void;
	size?: ComponentProps<typeof Button>["size"];
	title: ReactNode;
	variant?: ComponentProps<typeof Button>["variant"];
}) {
	const t = useText(commonText);
	return (
		<AlertDialog>
			<AlertDialogTrigger
				disabled={disabled}
				render={<Button size={size} variant={variant} />}
			>
				{label}
			</AlertDialogTrigger>
			<AlertDialogContent>
				<AlertDialogHeader>
					<AlertDialogTitle>{title}</AlertDialogTitle>
					{body ? (
						<AlertDialogDescription>{body}</AlertDialogDescription>
					) : null}
				</AlertDialogHeader>
				<AlertDialogFooter>
					<AlertDialogCancel>{t.cancel}</AlertDialogCancel>
					<AlertDialogAction onClick={onConfirm}>{t.confirm}</AlertDialogAction>
				</AlertDialogFooter>
			</AlertDialogContent>
		</AlertDialog>
	);
}

/** Horizontal scroll container so tables stay usable on phones. */
export function TableWrap({ children }: { children: ReactNode }) {
	return <div className="-mx-1 overflow-x-auto px-1">{children}</div>;
}

/** A link styled as a button (keeps link semantics: middle-click, open in new tab). */
export function LinkButton({
	href,
	...props
}: Omit<ComponentProps<typeof Button>, "render" | "nativeButton"> & {
	href: string;
}) {
	return (
		<Button
			nativeButton={false}
			render={<Link href={href as Route} />}
			{...props}
		/>
	);
}
