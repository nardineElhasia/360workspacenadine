"use client";

import { Button } from "@360workspacenadine/ui/components/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "@360workspacenadine/ui/components/dialog";
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "@360workspacenadine/ui/components/table";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { dayStartIso, MemberPicker } from "@/components/admin/shared";
import {
	ConfirmButton,
	FormDialog,
	QueryView,
	Section,
	StatCard,
	StatusBadge,
	TableWrap,
	TextInput,
} from "@/components/app/ui";
import { api, json, unwrap } from "@/lib/api";
import { useFormat } from "@/lib/format";
import { useText } from "@/lib/i18n";
import { commonText } from "@/lib/messages/common";
import { useApiMutation } from "@/lib/query";

import { settingsText } from "./text";

type Values = Partial<Record<string, string>>;
const exemptionsKey = ["admin", "debt-exemptions"] as const;
const privacyKey = ["admin", "privacy", "guests"] as const;
const DAY_MS = 86_400_000;

/** "Valid until" a day means through the end of that day. */
const endOfDayIso = (day: string) =>
	new Date(new Date(dayStartIso(day)).getTime() + DAY_MS).toISOString();

export function DebtExemptions() {
	const t = useText(settingsText);
	const c = useText(commonText);
	const f = useFormat();
	const list = useQuery({
		queryFn: () => unwrap(api.admin["debt-exemptions"].$get()),
		queryKey: exemptionsKey,
	});
	const grant = useApiMutation({
		invalidate: [exemptionsKey],
		mutationFn: (values: Values) =>
			unwrap(
				api.admin["debt-exemptions"][":userId"].$put(
					{ param: { userId: values.userId ?? "" } },
					json({
						expiresAt: values.expiresAt ? endOfDayIso(values.expiresAt) : null,
						reason: values.reason,
					})
				)
			),
		successMessage: t.saved,
	});
	const revoke = useApiMutation({
		invalidate: [exemptionsKey],
		mutationFn: (userId: string) =>
			unwrap(
				api.admin["debt-exemptions"][":userId"].$delete({ param: { userId } })
			),
		successMessage: t.saved,
	});
	return (
		<Section
			actions={
				<FormDialog
					onSubmit={(values) => grant.mutateAsync(values)}
					title={t.addExemption}
					trigger={t.addExemption}
				>
					<MemberPicker />
					<TextInput
						label={t.reason}
						maxLength={500}
						minLength={3}
						name="reason"
						required
					/>
					<TextInput label={t.expiresAt} name="expiresAt" type="date" />
				</FormDialog>
			}
			description={t.exemptionsHint}
			title={t.exemptions}
		>
			<QueryView
				empty={t.emptyExemptions}
				isEmpty={(data) => data.items.length === 0}
				query={list}
			>
				{(data) => (
					<TableWrap>
						<Table>
							<TableHeader>
								<TableRow>
									<TableHead>{t.member}</TableHead>
									<TableHead>{t.reasonColumn}</TableHead>
									<TableHead>{t.expires}</TableHead>
									<TableHead>{t.grantedOn}</TableHead>
									<TableHead>{c.actions}</TableHead>
								</TableRow>
							</TableHeader>
							<TableBody>
								{data.items.map((row) => (
									<TableRow key={row.userId}>
										<TableCell>{row.userName ?? row.userId}</TableCell>
										<TableCell className="whitespace-normal">
											{row.reason}
										</TableCell>
										<TableCell>
											{row.expiresAt ? f.dateTime(row.expiresAt) : t.noExpiry}
										</TableCell>
										<TableCell>{f.date(row.createdAt)}</TableCell>
										<TableCell>
											<ConfirmButton
												disabled={revoke.isPending}
												label={t.remove}
												onConfirm={() => revoke.mutate(row.userId)}
												title={t.removeTitle}
											/>
										</TableCell>
									</TableRow>
								))}
							</TableBody>
						</Table>
					</TableWrap>
				)}
			</QueryView>
		</Section>
	);
}

/** Irreversible: enabled only once the exact word is typed. Never triggered automatically. */
function ApplyAnonymization({ eligible }: { eligible: number }) {
	const t = useText(settingsText);
	const c = useText(commonText);
	const [open, setOpen] = useState(false);
	const [typed, setTyped] = useState("");
	const apply = useApiMutation({
		invalidate: [privacyKey],
		mutationFn: () =>
			unwrap(
				api.admin.privacy.guests.anonymize.$post({}, json({ confirm: true }))
			),
		onSuccess: () => {
			setOpen(false);
			setTyped("");
		},
		successMessage: t.appliedDone,
	});
	const confirmed = typed.trim() === t.applyWord;
	return (
		<Dialog
			onOpenChange={(next) => {
				setOpen(next);
				setTyped("");
			}}
			open={open}
		>
			<DialogTrigger
				disabled={eligible === 0}
				render={<Button variant="destructive" />}
			>
				{t.applyTitle}
			</DialogTrigger>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>{t.applyTitle}</DialogTitle>
					<DialogDescription>
						{t.applyBody} {t.eligible(eligible)}
					</DialogDescription>
				</DialogHeader>
				<TextInput
					autoComplete="off"
					label={t.typeToConfirm(t.applyWord)}
					onChange={(event) => setTyped(event.target.value)}
					value={typed}
				/>
				<DialogFooter>
					<Button onClick={() => setOpen(false)} variant="outline">
						{c.cancel}
					</Button>
					<Button
						aria-busy={apply.isPending}
						disabled={!confirmed || apply.isPending}
						onClick={() => apply.mutate()}
						variant="destructive"
					>
						{t.applyButton}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}

export function GuestPrivacy() {
	const t = useText(settingsText);
	const f = useFormat();
	const plan = useQuery({
		queryFn: () => unwrap(api.admin.privacy.guests.$get()),
		queryKey: privacyKey,
	});
	const reasonLabel = (reason: string) =>
		(t as Record<string, unknown>)[`reason_${reason}`] as string | undefined;
	return (
		<Section description={t.privacyHint} title={t.privacy}>
			<QueryView query={plan}>
				{({ plan: data }) => (
					<div className="grid gap-4">
						<p className="text-muted-foreground text-sm">
							{t.cutoff(f.date(data.cutoff))}
						</p>
						<div className="grid grid-cols-2 gap-3">
							<StatCard label={t.eligibleLabel} value={data.eligible.length} />
							<StatCard label={t.retainedLabel} value={data.retained.length} />
						</div>
						{data.retained.length > 0 ? (
							<TableWrap>
								<Table>
									<TableHeader>
										<TableRow>
											<TableHead>{t.guest}</TableHead>
											<TableHead>{t.lastActivity}</TableHead>
											<TableHead>{t.outstanding}</TableHead>
											<TableHead>{t.retainedReasons}</TableHead>
										</TableRow>
									</TableHeader>
									<TableBody>
										{data.retained.map((row) => (
											<TableRow key={row.guestId}>
												<TableCell className="font-mono text-xs">
													{row.guestId.slice(0, 8)}
												</TableCell>
												<TableCell>{f.date(row.lastActivityAt)}</TableCell>
												<TableCell className="tabular-nums">
													{f.money(row.outstandingDirham)}
												</TableCell>
												<TableCell className="flex flex-wrap gap-1">
													{row.reasons.map((reason) => (
														<StatusBadge key={reason} tone="warning">
															{reasonLabel(reason) ?? reason}
														</StatusBadge>
													))}
												</TableCell>
											</TableRow>
										))}
									</TableBody>
								</Table>
							</TableWrap>
						) : null}
						<div>
							<ApplyAnonymization eligible={data.eligible.length} />
						</div>
					</div>
				)}
			</QueryView>
		</Section>
	);
}
