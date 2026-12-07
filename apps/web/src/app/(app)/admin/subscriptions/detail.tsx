"use client";

import { Button } from "@360workspacenadine/ui/components/button";
import {
	Dialog,
	DialogContent,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "@360workspacenadine/ui/components/dialog";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useState } from "react";

import {
	ConfirmButton,
	FormDialog,
	QueryView,
	SelectInput,
	StatCard,
	StatusBadge,
	TextInput,
} from "@/components/app/ui";
import { api, json, unwrap } from "@/lib/api";
import { dinarsToDirhams, useFormat } from "@/lib/format";
import { useLocalName, useText } from "@/lib/i18n";
import { commonText, enumLabel, enumText } from "@/lib/messages/common";
import { useApiMutation } from "@/lib/query";
import { useAppSession } from "@/lib/session";

import { subscriptionsText } from "./text";

const CREDIT_TYPES = ["meeting_minutes", "printing_pages"] as const;
export const subscriptionsKey = ["admin", "subscriptions"] as const;

function MethodSelect() {
	const t = useText(subscriptionsText);
	const e = useText(enumText);
	return (
		<SelectInput
			defaultValue="cash"
			label={t.method}
			name="method"
			options={(["cash", "bank_transfer", "card_terminal"] as const).map(
				(method) => ({
					label: enumLabel(e, "method", method),
					value: method,
				})
			)}
		/>
	);
}

function CreditTypeSelect() {
	const t = useText(subscriptionsText);
	const e = useText(enumText);
	return (
		<SelectInput
			label={t.creditType}
			name="creditType"
			options={CREDIT_TYPES.map((type) => ({
				label: enumLabel(e, "credit", type),
				value: type,
			}))}
		/>
	);
}

const paymentBody = (values: Partial<Record<string, string>>) => ({
	amountDirham: dinarsToDirhams(values.amount ?? "0"),
	method: values.method,
	note: values.note,
	reference: values.reference,
});

/** One mutation per subscription action, refreshing the list and detail on success. */
function useAction<T>(fn: (input: T) => Promise<unknown>) {
	const t = useText(subscriptionsText);
	return useApiMutation({
		invalidate: [subscriptionsKey],
		mutationFn: fn,
		successMessage: t.done,
	});
}

function Actions({ id, status }: { id: string; status: string }) {
	const t = useText(subscriptionsText);
	const session = useAppSession();
	const localName = useLocalName();
	const route = api.admin.subscriptions[":id"];
	const param = { param: { id } };
	const pay = useAction((values: Record<string, string>) =>
		unwrap(
			route[":kind{payments|refunds}"].$post(
				{ param: { id, kind: "payments" } },
				json(paymentBody(values))
			)
		)
	);
	const refund = useAction((values: Record<string, string>) =>
		unwrap(
			route[":kind{payments|refunds}"].$post(
				{ param: { id, kind: "refunds" } },
				json(paymentBody(values))
			)
		)
	);
	const renew = useAction((values: Record<string, string>) =>
		unwrap(
			route.renew.$post(
				param,
				json(values.planId ? { planId: values.planId } : {})
			)
		)
	);
	const status_ = useAction(
		(input: { action: "suspend" | "resume" | "cancel"; reason?: string }) =>
			unwrap(
				route[":action{suspend|resume|cancel}"].$post(
					{ param: { action: input.action, id } },
					json(input.reason ? { reason: input.reason } : {})
				)
			)
	);
	const adjust = useAction((values: Record<string, string>) =>
		unwrap(
			route.adjustments.$post(
				param,
				json({
					creditType: values.creditType,
					delta: Math.trunc(Number(values.delta)),
					note: values.note,
				})
			)
		)
	);
	const [requestId, setRequestId] = useState(() => crypto.randomUUID());
	const usage = useAction((values: Record<string, string>) =>
		unwrap(
			route.usage.$post(
				param,
				json({
					amount: Math.trunc(Number(values.amount)),
					creditType: values.creditType,
					note: values.note,
					requestId,
				})
			)
		).then((result) => {
			setRequestId(crypto.randomUUID());
			return result;
		})
	);
	const plans = useQuery({
		enabled: session.can({ subscription: ["manage"] }),
		queryFn: () => unwrap(api.plans.$get({ query: {} })),
		queryKey: ["plans"],
	});
	const manage = session.can({ subscription: ["manage"] });
	const mayPay =
		session.has("payment.record") || session.has("payment.installment");
	return (
		<div className="flex flex-wrap gap-2" data-testid="subscription-actions">
			{mayPay && status === "pending_payment" ? (
				<FormDialog
					description={t.payHint}
					onSubmit={pay.mutateAsync}
					title={t.pay}
					trigger={t.pay}
					triggerSize="sm"
				>
					<TextInput
						label={t.amount}
						min={0.001}
						name="amount"
						required
						step="0.001"
						type="number"
					/>
					<MethodSelect />
					<TextInput label={t.reference} maxLength={120} name="reference" />
					<TextInput label={t.note} maxLength={500} name="note" />
				</FormDialog>
			) : null}
			{session.has("payment.refund") ? (
				<FormDialog
					description={t.refundHint}
					onSubmit={refund.mutateAsync}
					title={t.refund}
					trigger={t.refund}
					triggerSize="sm"
					triggerVariant="outline"
				>
					<TextInput
						label={t.amount}
						min={0.001}
						name="amount"
						required
						step="0.001"
						type="number"
					/>
					<MethodSelect />
					<TextInput label={t.reference} maxLength={120} name="reference" />
					<TextInput label={t.note} maxLength={500} name="note" />
				</FormDialog>
			) : null}
			{session.can({ subscription: ["record-usage"] }) &&
			status === "active" ? (
				<FormDialog
					description={t.usageHint}
					onSubmit={usage.mutateAsync}
					title={t.usage}
					trigger={t.usage}
					triggerSize="sm"
					triggerVariant="outline"
				>
					<CreditTypeSelect />
					<TextInput
						label={t.quantity}
						min={1}
						name="amount"
						required
						type="number"
					/>
					<TextInput label={t.note} maxLength={500} name="note" />
				</FormDialog>
			) : null}
			{manage ? (
				<>
					{status === "active" || status === "suspended" ? (
						<FormDialog
							description={t.renewHint}
							onSubmit={renew.mutateAsync}
							title={t.renew}
							trigger={t.renew}
							triggerSize="sm"
							triggerVariant="outline"
						>
							<SelectInput
								label={t.plan}
								name="planId"
								options={(plans.data?.items ?? []).map((plan) => ({
									label: localName(plan),
									value: plan.id,
								}))}
								placeholder={t.samePlan}
							/>
						</FormDialog>
					) : null}
					<FormDialog
						description={t.adjustHint}
						onSubmit={adjust.mutateAsync}
						title={t.adjust}
						trigger={t.adjust}
						triggerSize="sm"
						triggerVariant="outline"
					>
						<CreditTypeSelect />
						<TextInput
							label={t.delta}
							name="delta"
							required
							step={1}
							type="number"
						/>
						<TextInput
							label={t.note}
							maxLength={500}
							minLength={1}
							name="note"
							required
						/>
					</FormDialog>
					{status === "active" ? (
						<FormDialog
							onSubmit={(values) =>
								status_.mutateAsync({
									action: "suspend",
									reason: values.reason,
								})
							}
							title={t.suspend}
							trigger={t.suspend}
							triggerSize="sm"
							triggerVariant="outline"
						>
							<TextInput
								label={t.reasonOptional}
								maxLength={500}
								name="reason"
							/>
						</FormDialog>
					) : null}
					{status === "suspended" ? (
						<Button
							onClick={() => status_.mutate({ action: "resume" })}
							size="sm"
							variant="outline"
						>
							{t.resume}
						</Button>
					) : null}
					{["active", "suspended", "pending_payment"].includes(status) ? (
						<ConfirmButton
							body={t.cancelBody}
							label={t.cancel}
							onConfirm={() => status_.mutate({ action: "cancel" })}
							title={t.cancel}
							variant="destructive"
						/>
					) : null}
				</>
			) : null}
		</div>
	);
}

function Ledger({ id }: { id: string }) {
	const t = useText(subscriptionsText);
	const c = useText(commonText);
	const e = useText(enumText);
	const f = useFormat();
	const ledger = useInfiniteQuery({
		getNextPageParam: (page: { nextBefore: number | null }) =>
			page.nextBefore ?? undefined,
		initialPageParam: 0,
		queryFn: ({ pageParam }) => {
			// The ledger route reads its query itself, so the client does not type it.
			const args = {
				param: { id },
				query: {
					before: pageParam ? String(pageParam) : undefined,
					limit: "20",
				},
			};
			return unwrap(api.admin.subscriptions[":id"].ledger.$get(args));
		},
		queryKey: [...subscriptionsKey, id, "ledger"],
	});
	const items = ledger.data
		? { items: ledger.data.pages.flatMap((page) => page.items) }
		: undefined;
	return (
		<QueryView
			empty={t.noLedger}
			isEmpty={(data) => data.items.length === 0}
			query={{ ...ledger, data: items }}
		>
			{(data) => (
				<>
					<ul className="divide-y text-sm">
						{data.items.map((row) => (
							<li
								className="flex flex-wrap justify-between gap-2 py-1.5"
								key={row.id}
							>
								<span>
									{
										(t as Record<string, unknown>)[
											`reason_${row.reason}`
										] as string
									}{" "}
									· {enumLabel(e, "credit", row.creditType)}
									{row.note ? (
										<span className="text-muted-foreground"> — {row.note}</span>
									) : null}
								</span>
								<span className="tabular-nums" dir="ltr">
									{row.delta > 0 ? `+${row.delta}` : row.delta}
								</span>
								<span className="w-full text-muted-foreground text-xs">
									{f.dateTime(row.createdAt)}
								</span>
							</li>
						))}
					</ul>
					{ledger.hasNextPage ? (
						<Button
							className="mt-2"
							onClick={() => ledger.fetchNextPage()}
							size="sm"
							variant="outline"
						>
							{ledger.isFetchingNextPage ? c.loading : t.olderLedger}
						</Button>
					) : null}
				</>
			)}
		</QueryView>
	);
}

export function SubscriptionDetail({ id, name }: { id: string; name: string }) {
	const t = useText(subscriptionsText);
	const e = useText(enumText);
	const f = useFormat();
	const localName = useLocalName();
	const [open, setOpen] = useState(false);
	const detail = useQuery({
		enabled: open,
		queryFn: () =>
			unwrap(api.admin.subscriptions[":id"].$get({ param: { id } })),
		queryKey: [...subscriptionsKey, id],
	});
	return (
		<Dialog onOpenChange={setOpen} open={open}>
			<DialogTrigger render={<Button size="sm" variant="outline" />}>
				{t.details}
			</DialogTrigger>
			<DialogContent className="sm:max-w-2xl">
				<DialogHeader>
					<DialogTitle>{t.detailTitle(name)}</DialogTitle>
				</DialogHeader>
				<div className="max-h-[70vh] space-y-4 overflow-y-auto">
					<QueryView query={detail}>
						{(data) => (
							<div className="space-y-4 text-sm">
								<div className="flex flex-wrap items-center gap-2">
									<span className="font-medium">
										{localName(data.planSnapshot)}
									</span>
									<StatusBadge
										tone={data.status === "active" ? "success" : "warning"}
									>
										{enumLabel(e, "sub", data.status)}
									</StatusBadge>
									<span className="text-muted-foreground">
										{f.date(data.startsAt)} – {f.date(data.endsAt)}
									</span>
								</div>
								{"paidDirham" in data ? (
									<p>
										{t.paid(
											f.money(data.paidDirham),
											f.money(data.priceDirham)
										)}
									</p>
								) : null}
								<Actions id={id} status={data.status} />
								<div>
									<h3 className="mb-2 font-medium">{t.balances}</h3>
									<div className="grid grid-cols-2 gap-2">
										{CREDIT_TYPES.map((type) => (
											<StatCard
												key={type}
												label={enumLabel(e, "credit", type)}
												value={f.number(data.balances?.[type] ?? 0)}
											/>
										))}
									</div>
								</div>
								<div>
									<h3 className="mb-2 font-medium">{t.payments}</h3>
									<Payments
										payments={"payments" in data ? data.payments : undefined}
									/>
								</div>
								<div>
									<h3 className="mb-2 font-medium">{t.ledger}</h3>
									<Ledger id={id} />
								</div>
							</div>
						)}
					</QueryView>
				</div>
			</DialogContent>
		</Dialog>
	);
}

function Payments({
	payments,
}: {
	payments:
		| {
				amountDirham: number;
				id: string;
				kind: string;
				method: string;
				receivedAt: string;
				reference: string | null;
		  }[]
		| undefined;
}) {
	const t = useText(subscriptionsText);
	const e = useText(enumText);
	const f = useFormat();
	if (!payments) {
		return <p className="text-muted-foreground">{t.paymentsHidden}</p>;
	}
	if (payments.length === 0) {
		return <p className="text-muted-foreground">{t.noPayments}</p>;
	}
	return (
		<ul className="divide-y">
			{payments.map((payment) => (
				<li
					className="flex flex-wrap justify-between gap-2 py-1.5"
					key={payment.id}
				>
					<span>
						{(t as Record<string, unknown>)[`kind_${payment.kind}`] as string} ·{" "}
						{enumLabel(e, "method", payment.method)}
						{payment.reference ? ` · ${payment.reference}` : ""}
					</span>
					<span className="tabular-nums">{f.money(payment.amountDirham)}</span>
					<span className="w-full text-muted-foreground text-xs">
						{f.dateTime(payment.receivedAt)}
					</span>
				</li>
			))}
		</ul>
	);
}
