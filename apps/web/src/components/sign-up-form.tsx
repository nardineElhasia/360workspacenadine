import { signUpSchema } from "@360workspacenadine/auth/sign-up-schema";
import { Button } from "@360workspacenadine/ui/components/button";
import { useForm } from "@tanstack/react-form";
import { useRouter } from "next/navigation";
import { type FormEvent, useCallback, useRef, useState } from "react";
import { toast } from "sonner";

import { authClient } from "@/lib/auth-client";
import { useText } from "@/lib/i18n";
import { authText } from "@/lib/messages/auth";
import { translateRules, validationText } from "@/lib/messages/validation";

import { selectSubmitState, TextField } from "./form-field";
import Loader from "./loader";

/** Form status: idle → loading → success, or one of three explained, retryable errors. */
type Status =
	| { kind: "idle" | "loading" | "success" }
	| { kind: "validation" | "server" | "network"; message: string };

const SERVER_ERROR_STATUS = 500;
const TOO_MANY_REQUESTS = 429;

interface AuthError {
	code?: string;
	message?: string;
	status?: number;
}

/** Maps a Better Auth error response to a form status (4xx: input, 5xx/429: server, none: network). */
function errorStatus(
	error: AuthError,
	t: typeof authText.en,
	rules: typeof validationText.en
): Status {
	const status = error.status ?? 0;
	if (status === 0) {
		return { kind: "network", message: t.network };
	}
	if (status === TOO_MANY_REQUESTS) {
		return { kind: "server", message: t.rateLimited };
	}
	if (status >= SERVER_ERROR_STATUS) {
		return { kind: "server", message: t.server };
	}
	if (error.code === "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL") {
		return {
			kind: "validation",
			message: t.alreadyExists,
		};
	}
	return {
		kind: "validation",
		message: error.message
			? translateRules(rules, error.message)
			: t.checkDetails,
	};
}

export default function SignUpForm({
	onSwitchToSignIn,
}: {
	onSwitchToSignIn: () => void;
}) {
	const router = useRouter();
	const t = useText(authText);
	const rules = useText(validationText);
	const { isPending } = authClient.useSession();
	const [status, setStatus] = useState<Status>({ kind: "idle" });
	// Second guard besides the disabled button: one request at a time, even on Enter or double click.
	const inFlight = useRef<boolean>(false);

	const form = useForm({
		defaultValues: {
			email: "",
			name: "",
			password: "",
			phone: "",
		},
		onSubmit: async ({ value }) => {
			if (inFlight.current) {
				return;
			}
			if (typeof navigator !== "undefined" && !navigator.onLine) {
				setStatus({ kind: "network", message: t.network });
				return;
			}
			inFlight.current = true;
			setStatus({ kind: "loading" });
			try {
				const { error } = await authClient.signUp.email({
					email: value.email.trim(),
					name: value.name.trim(),
					password: value.password,
					phone: value.phone.trim(),
				});
				if (error) {
					setStatus(errorStatus(error, t, rules));
					return;
				}
				setStatus({ kind: "success" });
				toast.success(t.accountCreated);
				router.push("/home");
			} catch {
				// fetch rejects only when no response arrived (offline, DNS, CORS, server down).
				setStatus({ kind: "network", message: t.network });
			} finally {
				inFlight.current = false;
			}
		},
		validators: {
			onSubmit: signUpSchema,
		},
	});

	const handleSubmit = useCallback(
		(event: FormEvent<HTMLFormElement>) => {
			event.preventDefault();
			event.stopPropagation();
			form.handleSubmit();
		},
		[form]
	);

	if (isPending) {
		return <Loader />;
	}

	return (
		<div className="w-full">
			<div className="mb-8 space-y-2">
				<h1 className="font-heading font-semibold text-2xl sm:text-[1.75rem]">
					{t.createAccount}
				</h1>
				<p className="text-muted-foreground text-sm">{t.signUpSubtitle}</p>
			</div>

			<form className="space-y-5" onSubmit={handleSubmit}>
				<div>
					<form.Field name="name">
						{(field) => <TextField field={field} label={t.name} />}
					</form.Field>
				</div>

				<div>
					<form.Field name="email">
						{(field) => (
							<TextField field={field} label={t.email} type="email" />
						)}
					</form.Field>
				</div>

				<div>
					<form.Field name="phone">
						{(field) => (
							<TextField
								field={field}
								hint={rules.phoneHint}
								label={t.phone}
								type="tel"
							/>
						)}
					</form.Field>
				</div>

				<div>
					<form.Field name="password">
						{(field) => (
							<TextField field={field} label={t.password} type="password" />
						)}
					</form.Field>
				</div>

				<FormStatus status={status} t={t} />

				<form.Subscribe selector={selectSubmitState}>
					{({ canSubmit, isSubmitting }) => (
						<Button
							aria-busy={isSubmitting}
							className="w-full"
							disabled={!canSubmit || isSubmitting || status.kind === "success"}
							size="lg"
							type="submit"
						>
							{submitLabel(isSubmitting, status, t)}
						</Button>
					)}
				</form.Subscribe>
			</form>

			<div className="mt-6 border-t pt-6 text-center">
				<Button
					className="h-auto px-0 font-medium"
					onClick={onSwitchToSignIn}
					variant="link"
				>
					{t.haveAccount}
				</Button>
			</div>
		</div>
	);
}

function submitLabel(
	isSubmitting: boolean,
	status: Status,
	t: typeof authText.en
) {
	if (isSubmitting || status.kind === "loading") {
		return t.submitting;
	}
	if (status.kind === "success") {
		return t.accountCreatedButton;
	}
	if (status.kind === "server" || status.kind === "network") {
		return t.tryAgain;
	}
	return t.signUp;
}

/** In-form message for the current status (announced to screen readers). */
function FormStatus({ status, t }: { status: Status; t: typeof authText.en }) {
	if (status.kind === "success") {
		return (
			<p
				className="rounded-lg bg-success/10 px-3 py-2.5 text-sm text-success"
				data-status="success"
				role="status"
			>
				{t.accountCreatedRedirect}
			</p>
		);
	}
	if ("message" in status) {
		return (
			<p
				className="rounded-lg bg-brand-soft px-3 py-2.5 text-brand-text text-sm"
				data-status={status.kind}
				role="alert"
			>
				{status.message}
			</p>
		);
	}
	return null;
}
