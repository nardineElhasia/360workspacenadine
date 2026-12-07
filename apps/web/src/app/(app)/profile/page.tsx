"use client";

import { Button } from "@360workspacenadine/ui/components/button";
import { Input } from "@360workspacenadine/ui/components/input";
import { useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";

import {
	Field,
	PageHeader,
	Section,
	SelectInput,
	TextInput,
} from "@/components/app/ui";
import { api, json, unwrap, unwrapAuth } from "@/lib/api";
import { authClient } from "@/lib/auth-client";
import { useLocale, useText } from "@/lib/i18n";
import { isLocale } from "@/lib/locale";
import { enumLabel, enumText } from "@/lib/messages/common";
import { useApiMutation, useErrorText } from "@/lib/query";
import { sessionKeys, useAppSession } from "@/lib/session";

import { profileText } from "./text";

const MIN_PASSWORD = 10;

export default function ProfilePage() {
	const t = useText(profileText);
	const e = useText(enumText);
	const { me, role } = useAppSession();
	const { setLocale } = useLocale();

	const update = useApiMutation({
		invalidate: [sessionKeys.me],
		mutationFn: (changes: {
			locale?: "ar" | "en";
			name?: string;
			phone?: string;
		}) => unwrap(api.me.$patch({}, json(changes))),
		successMessage: t.saved,
	});

	const onDetails = (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		const data = new FormData(event.currentTarget);
		const name = String(data.get("name") ?? "").trim();
		const phone = String(data.get("phone") ?? "").trim();
		const locale = String(data.get("locale") ?? "");
		const changes: { locale?: "ar" | "en"; name?: string; phone?: string } = {};
		if (name && name !== me.name) {
			changes.name = name;
		}
		if (phone && phone !== me.phone) {
			changes.phone = phone;
		}
		if (isLocale(locale) && locale !== me.locale) {
			changes.locale = locale;
		}
		if (Object.keys(changes).length === 0) {
			toast.info(t.nothingChanged);
			return;
		}
		update.mutate(changes, {
			onSuccess: () => {
				if (changes.locale) {
					setLocale(changes.locale);
				}
			},
		});
	};

	return (
		<div>
			<PageHeader description={t.description} title={t.title} />
			<div className="grid gap-4 lg:grid-cols-2">
				<Section title={t.details}>
					<form
						className="grid gap-3"
						data-testid="profile-form"
						onSubmit={onDetails}
					>
						<TextInput
							defaultValue={me.name}
							label={t.name}
							maxLength={120}
							minLength={2}
							name="name"
							required
						/>
						<TextInput
							defaultValue={me.email}
							disabled
							hint={t.emailHint}
							label={t.email}
							readOnly
							type="email"
						/>
						<TextInput
							defaultValue={me.phone}
							dir="ltr"
							hint={t.phoneHint}
							label={t.phone}
							name="phone"
							required
							type="tel"
						/>
						<SelectInput
							defaultValue={me.locale ?? "ar"}
							label={t.language}
							name="locale"
							options={[
								{ label: t.arabic, value: "ar" },
								{ label: t.english, value: "en" },
							]}
						/>
						<p className="text-muted-foreground text-sm">
							{t.role}: {enumLabel(e, "role", role)}
						</p>
						<Button
							aria-busy={update.isPending}
							disabled={update.isPending}
							type="submit"
						>
							{t.save}
						</Button>
					</form>
				</Section>
				<PasswordSection />
			</div>
		</div>
	);
}

function PasswordSection() {
	const t = useText(profileText);
	const errorText = useErrorText();
	const client = useQueryClient();
	const [error, setError] = useState<string | null>(null);
	const [pending, setPending] = useState(false);

	const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		const form = event.currentTarget;
		const data = new FormData(form);
		const currentPassword = String(data.get("currentPassword") ?? "");
		const newPassword = String(data.get("newPassword") ?? "");
		if (newPassword.length < MIN_PASSWORD) {
			setError(t.tooShort);
			return;
		}
		if (newPassword !== data.get("confirmPassword")) {
			setError(t.mismatch);
			return;
		}
		setError(null);
		setPending(true);
		try {
			await unwrapAuth(
				authClient.changePassword({
					currentPassword,
					newPassword,
					revokeOtherSessions: data.get("revokeOthers") === "on",
				})
			);
			form.reset();
			toast.success(t.passwordChanged);
			await client.invalidateQueries({ queryKey: sessionKeys.me });
		} catch (failure) {
			const message =
				failure instanceof Error &&
				"code" in failure &&
				failure.code === "INVALID_PASSWORD"
					? t.wrongPassword
					: errorText(failure);
			setError(message);
		} finally {
			setPending(false);
		}
	};

	return (
		<Section title={t.password}>
			<form className="grid gap-3" onSubmit={onSubmit}>
				<TextInput
					autoComplete="current-password"
					label={t.currentPassword}
					name="currentPassword"
					required
					type="password"
				/>
				<TextInput
					autoComplete="new-password"
					label={t.newPassword}
					maxLength={128}
					minLength={MIN_PASSWORD}
					name="newPassword"
					required
					type="password"
				/>
				<TextInput
					autoComplete="new-password"
					label={t.confirmPassword}
					name="confirmPassword"
					required
					type="password"
				/>
				<Field label={t.revokeOthers}>
					{(id) => (
						<Input
							className="size-4"
							defaultChecked
							id={id}
							name="revokeOthers"
							type="checkbox"
						/>
					)}
				</Field>
				{error ? (
					<p className="text-destructive text-sm" role="alert">
						{error}
					</p>
				) : null}
				<Button aria-busy={pending} disabled={pending} type="submit">
					{t.changePassword}
				</Button>
			</form>
		</Section>
	);
}
