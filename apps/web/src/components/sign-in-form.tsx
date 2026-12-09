import { Button } from "@360workspacenadine/ui/components/button";
import { useForm } from "@tanstack/react-form";
import { useRouter } from "next/navigation";
import { type FormEvent, useCallback } from "react";
import { toast } from "sonner";
import z from "zod";

import { authClient } from "@/lib/auth-client";
import { useText } from "@/lib/i18n";
import { authText } from "@/lib/messages/auth";

import { selectSubmitState, TextField } from "./form-field";
import Loader from "./loader";

export default function SignInForm({
	onSwitchToSignUp,
}: {
	onSwitchToSignUp: () => void;
}) {
	const router = useRouter();
	const t = useText(authText);
	const { isPending } = authClient.useSession();

	const form = useForm({
		defaultValues: {
			email: "",
			password: "",
		},
		onSubmit: async ({ value }) => {
			await authClient.signIn.email(
				{
					email: value.email,
					password: value.password,
				},
				{
					onError: (error) => {
						const { status } = error.error;
						if (status === 401) {
							toast.error(t.invalidCredentials);
						} else if (status === 429) {
							toast.error(t.rateLimited);
						} else {
							toast.error(status ? t.server : t.network);
						}
					},
					onSuccess: () => {
						toast.success(t.signInSuccess);
						router.push("/home");
					},
				}
			);
		},
		validators: {
			onSubmit: z.object({
				email: z.email("Invalid email address"),
				password: z.string().min(8, "Password must be at least 8 characters"),
			}),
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
					{t.welcome}
				</h1>
				<p className="text-muted-foreground text-sm">{t.signInSubtitle}</p>
			</div>

			<form className="space-y-5" onSubmit={handleSubmit}>
				<div>
					<form.Field name="email">
						{(field) => (
							<TextField field={field} label={t.email} type="email" />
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

				<form.Subscribe selector={selectSubmitState}>
					{({ canSubmit, isSubmitting }) => (
						<Button
							className="w-full"
							disabled={!canSubmit || isSubmitting}
							size="lg"
							type="submit"
						>
							{isSubmitting ? t.submitting : t.signIn}
						</Button>
					)}
				</form.Subscribe>
			</form>

			<div className="mt-6 border-t pt-6 text-center">
				<Button
					className="h-auto px-0 font-medium"
					onClick={onSwitchToSignUp}
					variant="link"
				>
					{t.needAccount}
				</Button>
			</div>
		</div>
	);
}
