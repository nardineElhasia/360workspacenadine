"use client";

import { useQuery } from "@tanstack/react-query";
import { UserPlus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import {
	FormDialog,
	LinkButton,
	PageHeader,
	QueryView,
	Section,
	SelectInput,
	StatCard,
	StatusBadge,
	TextInput,
} from "@/components/app/ui";
import {
	type Person,
	PersonPicker,
	StandingNote,
} from "@/components/reception/person-picker";
import { api, json, unwrap, unwrapAuth } from "@/lib/api";
import { authClient } from "@/lib/auth-client";
import { useFormat } from "@/lib/format";
import { useText } from "@/lib/i18n";
import { enumLabel, enumText } from "@/lib/messages/common";
import { useApiMutation } from "@/lib/query";
import { useAppSession } from "@/lib/session";

import { peopleText } from "./text";

function RegisterMember() {
	const t = useText(peopleText);
	const register = useApiMutation({
		invalidate: [["admin", "users"]],
		mutationFn: ({
			email,
			name,
			password,
			phone,
		}: Partial<Record<string, string>>) =>
			unwrapAuth(
				authClient.admin.createUser({
					data: { phone: phone ?? "" },
					email: email ?? "",
					name: name ?? "",
					password: password ?? "",
				})
			),
		onSuccess: (_result, values) =>
			toast.success(t.registered(values.name ?? "")),
		successMessage: false,
	});
	return (
		<Section
			actions={
				<FormDialog
					onSubmit={(values) => register.mutateAsync(values)}
					submitLabel={t.register}
					title={t.registerTitle}
					trigger={
						<>
							<UserPlus aria-hidden />
							{t.register}
						</>
					}
				>
					<p className="text-muted-foreground text-xs">{t.registerHelp}</p>
					<TextInput
						autoComplete="off"
						label={t.name}
						maxLength={120}
						minLength={2}
						name="name"
						required
					/>
					<TextInput
						autoComplete="off"
						label={t.email}
						name="email"
						required
						type="email"
					/>
					<TextInput
						autoComplete="off"
						dir="ltr"
						label={t.phone}
						name="phone"
						pattern="\+?[0-9\s\-]{7,20}"
						placeholder="+218912345678"
						required
						type="tel"
					/>
					<TextInput
						autoComplete="new-password"
						label={t.password}
						maxLength={128}
						minLength={10}
						name="password"
						required
						type="password"
					/>
				</FormDialog>
			}
			title={t.registerTitle}
		>
			<p className="text-muted-foreground text-sm">{t.registerHelp}</p>
		</Section>
	);
}

function UsageDialog({ subscriptionId }: { subscriptionId: string }) {
	const t = useText(peopleText);
	const e = useText(enumText);
	// One id per intended usage: a retry after a lost response is not charged twice.
	const [requestId, setRequestId] = useState(() => crypto.randomUUID());
	const usage = useApiMutation({
		invalidate: [["reception", "member"]],
		mutationFn: (values: Record<string, string>) =>
			unwrap(
				api.admin.subscriptions[":id"].usage.$post(
					{ param: { id: subscriptionId } },
					json({
						amount: Number(values.amount),
						creditType: values.creditType,
						note: values.note,
						requestId,
					})
				)
			),
		onSuccess: () => setRequestId(crypto.randomUUID()),
		successMessage: t.usageRecorded,
	});
	return (
		<FormDialog
			onSubmit={(values) => usage.mutateAsync(values)}
			title={t.usageTitle}
			trigger={t.recordUsage}
			triggerSize="sm"
			triggerVariant="outline"
		>
			<SelectInput
				label={t.creditType}
				name="creditType"
				options={[
					{ label: e.credit_meeting_minutes, value: "meeting_minutes" },
					{ label: e.credit_printing_pages, value: "printing_pages" },
				]}
				required
			/>
			<TextInput
				label={t.amount}
				min={1}
				name="amount"
				required
				type="number"
			/>
			<TextInput label={t.note} maxLength={500} name="note" />
		</FormDialog>
	);
}

function MemberDetails({ member }: { member: Person }) {
	const t = useText(peopleText);
	const e = useText(enumText);
	const f = useFormat();
	const session = useAppSession();
	const subscriptions = useQuery({
		queryFn: () =>
			unwrap(
				api.admin.subscriptions.$get({
					query: { limit: "10", userId: member.id },
				})
			),
		queryKey: ["reception", "member", member.id, "subscriptions"],
	});
	const active = subscriptions.data?.items.find(
		(item) => item.status === "active"
	);
	const detail = useQuery({
		enabled: Boolean(active),
		queryFn: () =>
			unwrap(
				api.admin.subscriptions[":id"].$get({ param: { id: active?.id ?? "" } })
			),
		queryKey: ["reception", "member", member.id, "subscription", active?.id],
	});
	const canUse = session.can({ subscription: ["record-usage"] });
	return (
		<div className="mt-3 space-y-3">
			<StandingNote userId={member.id} />
			{detail.data?.balances ? (
				<div>
					<h3 className="mb-2 font-medium text-sm">{t.balances}</h3>
					<div className="grid grid-cols-2 gap-2 sm:max-w-md">
						{Object.entries(detail.data.balances).map(([type, amount]) => (
							<StatCard
								key={type}
								label={enumLabel(e, "credit", type)}
								value={f.number(amount)}
							/>
						))}
					</div>
				</div>
			) : null}
			<h3 className="font-medium text-sm">{t.subscriptions}</h3>
			<QueryView
				empty={t.noSubscriptions}
				isEmpty={(data) => data.items.length === 0}
				query={subscriptions}
			>
				{(data) => (
					<ul className="divide-y border text-sm">
						{data.items.map((item) => (
							<li
								className="flex flex-wrap items-center gap-2 p-2"
								key={item.id}
							>
								<span className="font-medium">{item.planCode}</span>
								<StatusBadge
									tone={item.status === "active" ? "success" : "neutral"}
								>
									{enumLabel(e, "sub", item.status)}
								</StatusBadge>
								<span className="text-muted-foreground">
									{f.date(item.startsAt)} – {f.date(item.endsAt)}
								</span>
								{canUse && item.status === "active" ? (
									<span className="ms-auto">
										<UsageDialog subscriptionId={item.id} />
									</span>
								) : null}
							</li>
						))}
					</ul>
				)}
			</QueryView>
		</div>
	);
}

function Guests() {
	const t = useText(peopleText);
	const [guest, setGuest] = useState<Person | null>(null);
	const add = useApiMutation({
		invalidate: [["reception", "person-search"]],
		mutationFn: (values: Record<string, string>) => {
			if (!(values.phone || values.email)) {
				throw new Error(t.guestNeedsContact);
			}
			return unwrap(
				api.reception.guests.$post(
					{},
					json({
						email: values.email,
						fullName: values.fullName,
						notes: values.notes,
						phone: values.phone,
					})
				)
			);
		},
		onSuccess: (created) => {
			toast.success(t.guestAdded(created.fullName));
			setGuest({
				detail: [created.phone, created.email].filter(Boolean).join(" · "),
				id: created.id,
				kind: "guest",
				name: created.fullName,
			});
		},
		successMessage: false,
	});
	return (
		<Section
			actions={
				<FormDialog
					onSubmit={(values) => add.mutateAsync(values)}
					title={t.addGuest}
					trigger={t.addGuest}
					triggerVariant="outline"
				>
					<TextInput
						label={t.guestName}
						maxLength={120}
						minLength={2}
						name="fullName"
						required
					/>
					<TextInput
						dir="ltr"
						label={t.phone}
						name="phone"
						placeholder="+218912345678"
						type="tel"
					/>
					<TextInput label={t.email} name="email" type="email" />
					<TextInput label={t.notes} maxLength={500} name="notes" />
				</FormDialog>
			}
			description={t.guestsHelp}
			title={t.guestsTitle}
		>
			<PersonPicker kinds={["guest"]} onChange={setGuest} value={guest} />
			{guest ? (
				<div className="mt-2">
					<LinkButton href="/reception/bookings" size="sm" variant="outline">
						{t.bookForGuest}
					</LinkButton>
				</div>
			) : null}
		</Section>
	);
}

export default function ReceptionPeople() {
	const t = useText(peopleText);
	const session = useAppSession();
	const [member, setMember] = useState<Person | null>(null);
	return (
		<div>
			<PageHeader description={t.description} title={t.title} />
			{session.can({ user: ["create"] }) ? <RegisterMember /> : null}
			<Section title={t.lookupTitle}>
				<PersonPicker kinds={["member"]} onChange={setMember} value={member} />
				{member ? <MemberDetails member={member} /> : null}
			</Section>
			<Guests />
		</div>
	);
}
