import { signUpSchema } from "@360workspacenadine/auth/sign-up-schema";
import { Button } from "@360workspacenadine/ui/components/button";
import { useForm } from "@tanstack/react-form";
import { useRouter } from "next/navigation";
import { type FormEvent, useCallback, useRef, useState } from "react";
import { toast } from "sonner";

import { authClient } from "@/lib/auth-client";

import { selectSubmitState, TextField } from "./form-field";
import Loader from "./loader";

/** Form status: idle → loading → success, or one of three explained, retryable errors. */
type Status =
	| { kind: "idle" | "loading" | "success" }
	| { kind: "validation" | "server" | "network"; message: string };

const NETWORK_MESSAGE =
	"Could not reach the server. Check your connection and try again; your details are kept.";
const SERVER_MESSAGE =
	"The server could not complete the registration. Please try again in a moment.";
const RATE_LIMIT_MESSAGE =
	"Too many attempts. Please wait a minute, then try again.";
const SERVER_ERROR_STATUS = 500;
const TOO_MANY_REQUESTS = 429;

interface AuthError {
	code?: string;
	message?: string;
	status?: number;
}

/** Maps a Better Auth error response to a form status (4xx: input, 5xx/429: server, none: network). */
function errorStatus(error: AuthError): Status {
	const status = error.status ?? 0;
	if (status === 0) {
		return { kind: "network", message: NETWORK_MESSAGE };
	}
	if (status === TOO_MANY_REQUESTS) {
		return { kind: "server", message: RATE_LIMIT_MESSAGE };
	}
	if (status >= SERVER_ERROR_STATUS) {
		return { kind: "server", message: SERVER_MESSAGE };
	}
	if (error.code === "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL") {
		return {
			kind: "validation",
			message:
				"An account with this email already exists. Sign in instead, or use another email.",
		};
	}
	return {
		kind: "validation",
		message: error.message || "Please check the highlighted details.",
	};
}

export default function SignUpForm({
	onSwitchToSignIn,
}: {
	onSwitchToSignIn: () => void;
}) {
	const router = useRouter();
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
				setStatus({ kind: "network", message: NETWORK_MESSAGE });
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
					setStatus(errorStatus(error));
					return;
				}
				setStatus({ kind: "success" });
				toast.success("Account created. An administrator will review it.");
				router.push("/dashboard");
			} catch {
				// fetch rejects only when no response arrived (offline, DNS, CORS, server down).
				setStatus({ kind: "network", message: NETWORK_MESSAGE });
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
		<div className="mx-auto mt-10 w-full max-w-md p-6">
			<h1 className="mb-6 text-center font-bold text-3xl">Create Account</h1>

			<form className="space-y-4" onSubmit={handleSubmit}>
				<div>
					<form.Field name="name">
						{(field) => <TextField field={field} label="Name" />}
					</form.Field>
				</div>

				<div>
					<form.Field name="email">
						{(field) => <TextField field={field} label="Email" type="email" />}
					</form.Field>
				</div>

				<div>
					<form.Field name="phone">
						{(field) => <TextField field={field} label="Phone" type="tel" />}
					</form.Field>
				</div>

				<div>
					<form.Field name="password">
						{(field) => (
							<TextField field={field} label="Password" type="password" />
						)}
					</form.Field>
				</div>

				<FormStatus status={status} />

				<form.Subscribe selector={selectSubmitState}>
					{({ canSubmit, isSubmitting }) => (
						<Button
							aria-busy={isSubmitting}
							className="w-full"
							disabled={!canSubmit || isSubmitting || status.kind === "success"}
							type="submit"
						>
							{submitLabel(isSubmitting, status)}
						</Button>
					)}
				</form.Subscribe>
			</form>

			<div className="mt-4 text-center">
				<Button
					className="text-indigo-600 hover:text-indigo-800"
					onClick={onSwitchToSignIn}
					variant="link"
				>
					Already have an account? Sign In
				</Button>
			</div>
		</div>
	);
}

function submitLabel(isSubmitting: boolean, status: Status) {
	if (isSubmitting || status.kind === "loading") {
		return "Submitting...";
	}
	if (status.kind === "success") {
		return "Account created";
	}
	if (status.kind === "server" || status.kind === "network") {
		return "Try again";
	}
	return "Sign Up";
}

/** In-form message for the current status (announced to screen readers). */
function FormStatus({ status }: { status: Status }) {
	if (status.kind === "success") {
		return (
			<p data-status="success" role="status">
				Account created. An administrator will review it; redirecting…
			</p>
		);
	}
	if ("message" in status) {
		return (
			<p className="text-red-500" data-status={status.kind} role="alert">
				{status.message}
			</p>
		);
	}
	return null;
}
