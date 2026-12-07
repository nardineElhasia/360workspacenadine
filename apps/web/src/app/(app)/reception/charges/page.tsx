"use client";

import { Button } from "@360workspacenadine/ui/components/button";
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

import {
	FormDialog,
	PageHeader,
	QueryView,
	Section,
	SelectInput,
	StatCard,
	StatusBadge,
	TableWrap,
	TextInput,
} from "@/components/app/ui";
import { api, json, unwrap } from "@/lib/api";
import { dinarsToDirhams, dirhamsToDinars, useFormat } from "@/lib/format";
import { useText } from "@/lib/i18n";
import { commonText, enumLabel, enumText } from "@/lib/messages/common";
import { useApiMutation } from "@/lib/query";
import { useAppSession } from "@/lib/session";

import { chargesText } from "./text";

type State = "open" | "review" | "settled";
const STATES: State[] = ["open", "review", "settled"];

function MethodFields() {
	const t = useText(chargesText);
	const e = useText(enumText);
	return (
		<>
			<SelectInput
				label={t.method}
				name="method"
				options={[
					{ label: e.method_cash, value: "cash" },
					{ label: e.method_card_terminal, value: "card_terminal" },
					{ label: e.method_bank_transfer, value: "bank_transfer" },
				]}
				required
			/>
			<TextInput label={t.reference} maxLength={120} name="reference" />
			<TextInput label={t.note} maxLength={500} name="note" />
		</>
	);
}

function ApproveButton({ id }: { id: string }) {
	const t = useText(chargesText);
	const approve = useApiMutation({
		invalidate: [["reception", "charges"]],
		mutationFn: (values: Record<string, string>) =>
			unwrap(
				api.admin.charges[":id"].approve.$post(
					{ param: { id } },
					json(values.reason ? { reason: values.reason } : {})
				)
			),
		successMessage: t.recorded,
	});
	return (
		<FormDialog
			onSubmit={(values) => approve.mutateAsync(values)}
			title={t.approveTitle}
			trigger={t.approve}
			triggerSize="sm"
		>
			<TextInput label={t.reason} maxLength={500} name="reason" />
		</FormDialog>
	);
}

type AdjustKind = "discount" | "waiver" | "correction";

interface ChargeSummary {
	approvedAt: string | null;
	dueDirham: number;
	id: string;
	paidDirham: number;
	requiresReview: boolean;
}

function allowedAdjustments(
	has: (
		permission: Parameters<ReturnType<typeof useAppSession>["has"]>[0]
	) => boolean,
	remaining: number
): AdjustKind[] {
	const kinds: AdjustKind[] = [];
	if (has("charge.discount") && remaining > 0) {
		kinds.push("discount");
	}
	if (has("charge.waive") && remaining > 0) {
		kinds.push("waiver");
	}
	if (has("charge.adjust")) {
		kinds.push("correction");
	}
	return kinds;
}

function AdjustDialog({
	chargeId,
	kind,
	remaining,
}: {
	chargeId: string;
	kind: AdjustKind;
	remaining: number;
}) {
	const t = useText(chargesText);
	// One key per intended adjustment: a retry after a lost response is applied once.
	const [idempotencyKey, setKey] = useState(() => crypto.randomUUID());
	const adjust = useApiMutation({
		invalidate: [["reception", "charges"]],
		mutationFn: (values: Record<string, string>) =>
			unwrap(
				api.admin.charges[":id"].adjustments.$post(
					{ param: { id: chargeId } },
					json({
						amountDirham: dinarsToDirhams(values.amount),
						idempotencyKey,
						kind,
						reason: values.reason,
					})
				)
			),
		onSuccess: () => setKey(crypto.randomUUID()),
		successMessage: t.recorded,
	});
	const copy = {
		correction: { help: undefined, label: t.correct, title: t.correctTitle },
		discount: {
			help: t.discountHelp,
			label: t.discount,
			title: t.discountTitle,
		},
		waiver: { help: undefined, label: t.waive, title: t.waiveTitle },
	}[kind];
	const signed = kind === "correction";
	return (
		<FormDialog
			description={copy.help}
			onSubmit={(values) => adjust.mutateAsync(values)}
			title={copy.title}
			trigger={copy.label}
			triggerSize="sm"
			triggerVariant="outline"
		>
			<TextInput
				label={signed ? t.signedAmount : t.amountLyd}
				max={signed ? undefined : dirhamsToDinars(remaining)}
				min={signed ? undefined : "0.001"}
				name="amount"
				required
				step="0.001"
				type="number"
			/>
			<TextInput
				label={t.reason}
				maxLength={500}
				minLength={3}
				name="reason"
				required
			/>
		</FormDialog>
	);
}

function MoneyDialog({
	charge,
	fullOnly = false,
	kind,
}: {
	charge: ChargeSummary;
	/** Only `payment.record` (no installments): the full remaining amount is collected. */
	fullOnly?: boolean;
	kind: "payments" | "refunds";
}) {
	const t = useText(chargesText);
	const remaining = charge.dueDirham - charge.paidDirham;
	const money = useApiMutation({
		invalidate: [["reception", "charges"]],
		mutationFn: (values: Record<string, string>) =>
			unwrap(
				api.admin.charges[":id"][":kind{payments|refunds}"].$post(
					{ param: { id: charge.id, kind } },
					json({
						amountDirham: dinarsToDirhams(values.amount),
						method: values.method,
						note: values.note,
						reference: values.reference,
					})
				)
			),
		successMessage: t.recorded,
	});
	const isPayment = kind === "payments";
	return (
		<FormDialog
			description={fullOnly ? t.payHelpFull : undefined}
			onSubmit={(values) => money.mutateAsync(values)}
			title={isPayment ? t.payTitle : t.refundTitle}
			trigger={isPayment ? t.pay : t.refund}
			triggerSize="sm"
			triggerVariant={isPayment ? "default" : "outline"}
		>
			<TextInput
				defaultValue={
					isPayment ? String(dirhamsToDinars(remaining)) : undefined
				}
				label={t.amountLyd}
				max={dirhamsToDinars(isPayment ? remaining : charge.paidDirham)}
				min="0.001"
				name="amount"
				readOnly={fullOnly}
				required
				step="0.001"
				type="number"
			/>
			<MethodFields />
		</FormDialog>
	);
}

function ChargeActions({ charge }: { charge: ChargeSummary }) {
	const t = useText(chargesText);
	const { has } = useAppSession();
	const remaining = charge.dueDirham - charge.paidDirham;
	const partial = has("payment.installment");
	const canPay = remaining > 0 && (has("payment.record") || partial);
	const canRefund = charge.paidDirham > 0 && has("payment.refund");
	const canApprove =
		charge.requiresReview && !charge.approvedAt && has("charge.approve");
	const adjustKinds = allowedAdjustments(has, remaining);
	if (!(canPay || canRefund || canApprove || adjustKinds.length > 0)) {
		return <p className="text-muted-foreground text-sm">{t.noActions}</p>;
	}
	return (
		<div className="flex flex-wrap gap-2">
			{canPay ? (
				<MoneyDialog charge={charge} fullOnly={!partial} kind="payments" />
			) : null}
			{canRefund ? <MoneyDialog charge={charge} kind="refunds" /> : null}
			{adjustKinds.map((kind) => (
				<AdjustDialog
					chargeId={charge.id}
					key={kind}
					kind={kind}
					remaining={remaining}
				/>
			))}
			{canApprove ? <ApproveButton id={charge.id} /> : null}
		</div>
	);
}

function ChargeDetail({ id }: { id: string }) {
	const t = useText(chargesText);
	const e = useText(enumText);
	const f = useFormat();
	const detail = useQuery({
		queryFn: () => unwrap(api.admin.charges[":id"].$get({ param: { id } })),
		queryKey: ["reception", "charges", "detail", id],
	});
	return (
		<QueryView query={detail}>
			{(charge) => (
				<div className="space-y-3" data-testid="charge-detail">
					<div className="grid grid-cols-2 gap-2 md:grid-cols-4">
						<StatCard label={t.amount} value={f.money(charge.amountDirham)} />
						<StatCard label={t.due} value={f.money(charge.dueDirham)} />
						<StatCard label={t.paid} value={f.money(charge.paidDirham)} />
						<StatCard
							label={t.remaining}
							tone={
								charge.dueDirham > charge.paidDirham ? "warning" : undefined
							}
							value={f.money(charge.dueDirham - charge.paidDirham)}
						/>
					</div>
					{charge.overtimeReview ? (
						<div className="border p-2 text-sm">
							<p className="mb-1 font-medium">{t.overtimeReview}</p>
							<p>
								{t.billedMinutes}:{" "}
								{f.number(charge.overtimeReview.billedMinutes)} ·{" "}
								{t.actualMinutes}:{" "}
								{f.number(charge.overtimeReview.actualBillableMinutes)} ·{" "}
								{t.uncapped}:{" "}
								{f.money(charge.overtimeReview.uncappedAmountDirham)}
							</p>
							<div className="mt-1 flex gap-1">
								{charge.overtimeReview.capped ? (
									<StatusBadge tone="warning">{t.capped}</StatusBadge>
								) : null}
								{charge.overtimeReview.stillInside ? (
									<StatusBadge tone="info">{t.stillInside}</StatusBadge>
								) : null}
							</div>
						</div>
					) : null}
					<div className="grid gap-3 md:grid-cols-2">
						<div>
							<p className="mb-1 font-medium text-sm">
								{t.adjustments} · {t.discountTotal}:{" "}
								{f.money(charge.discountDirham)}
							</p>
							{charge.adjustments.length === 0 ? (
								<p className="text-muted-foreground text-sm">{t.none}</p>
							) : (
								<ul className="divide-y border text-sm">
									{charge.adjustments.map((item) => (
										<li className="p-2" key={item.id}>
											{item.kind} · {f.money(item.deltaDirham)} · {item.reason}{" "}
											· {f.dateTime(item.createdAt)}
										</li>
									))}
								</ul>
							)}
						</div>
						<div>
							<p className="mb-1 font-medium text-sm">{t.payments}</p>
							{charge.payments.length === 0 ? (
								<p className="text-muted-foreground text-sm">{t.none}</p>
							) : (
								<ul className="divide-y border text-sm">
									{charge.payments.map((item) => (
										<li className="p-2" key={item.id}>
											{item.kind === "refund" ? "−" : "+"}
											{f.money(item.amountDirham)} ·{" "}
											{enumLabel(e, "method", item.method)}
											{item.reference ? ` · ${item.reference}` : ""} ·{" "}
											{f.dateTime(item.createdAt)}
										</li>
									))}
								</ul>
							)}
						</div>
					</div>
					<ChargeActions charge={charge} />
				</div>
			)}
		</QueryView>
	);
}

export default function ReceptionCharges() {
	const t = useText(chargesText);
	const c = useText(commonText);
	const e = useText(enumText);
	const f = useFormat();
	const [state, setState] = useState<State>("open");
	const [selected, setSelected] = useState<string | null>(null);
	const labels: Record<State, string> = {
		open: t.stateOpen,
		review: t.stateReview,
		settled: t.stateSettled,
	};
	const charges = useQuery({
		queryFn: () => unwrap(api.admin.charges.$get({ query: { state } })),
		queryKey: ["reception", "charges", state],
	});
	return (
		<div>
			<PageHeader description={t.description} title={t.title} />
			<div className="mb-3 flex flex-wrap gap-1" role="tablist">
				{STATES.map((value) => (
					<Button
						aria-selected={state === value}
						key={value}
						onClick={() => {
							setState(value);
							setSelected(null);
						}}
						role="tab"
						size="sm"
						variant={state === value ? "default" : "outline"}
					>
						{labels[value]}
					</Button>
				))}
			</div>
			{selected ? (
				<Section
					actions={
						<Button
							onClick={() => setSelected(null)}
							size="sm"
							variant="outline"
						>
							{t.hide}
						</Button>
					}
					title={t.details}
				>
					<ChargeDetail id={selected} />
				</Section>
			) : null}
			<QueryView
				empty={t.empty}
				isEmpty={(data) => data.items.length === 0}
				query={charges}
			>
				{(data) => (
					<TableWrap>
						<Table>
							<TableHeader>
								<TableRow>
									<TableHead>{t.person}</TableHead>
									<TableHead>{t.kind}</TableHead>
									<TableHead>{t.descriptionCol}</TableHead>
									<TableHead>{t.due}</TableHead>
									<TableHead>{t.paid}</TableHead>
									<TableHead>{t.created}</TableHead>
									<TableHead>{c.actions}</TableHead>
								</TableRow>
							</TableHeader>
							<TableBody>
								{data.items.map((charge) => (
									<TableRow data-charge={charge.id} key={charge.id}>
										<TableCell className="font-medium">
											{charge.personName ?? c.none}
										</TableCell>
										<TableCell>
											{enumLabel(e, "charge", charge.kind)}
											{charge.requiresReview && !charge.approvedAt ? (
												<span className="ms-1">
													<StatusBadge tone="warning">{t.review}</StatusBadge>
												</span>
											) : null}
										</TableCell>
										<TableCell className="max-w-64 truncate">
											{charge.description}
										</TableCell>
										<TableCell>{f.money(charge.dueDirham)}</TableCell>
										<TableCell>{f.money(charge.paidDirham)}</TableCell>
										<TableCell>{f.date(charge.createdAt)}</TableCell>
										<TableCell>
											<Button
												onClick={() => setSelected(charge.id)}
												size="sm"
												variant={selected === charge.id ? "default" : "outline"}
											>
												{t.details}
											</Button>
										</TableCell>
									</TableRow>
								))}
							</TableBody>
						</Table>
					</TableWrap>
				)}
			</QueryView>
		</div>
	);
}
