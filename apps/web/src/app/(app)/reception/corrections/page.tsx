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
import { toast } from "sonner";

import {
	FormDialog,
	PageHeader,
	QueryView,
	Section,
	SelectInput,
	StatusBadge,
	TableWrap,
	TextInput,
} from "@/components/app/ui";
import { receptionText } from "@/components/reception/text";
import {
	dayRange,
	zonedTime,
	zonedToIso,
} from "@/components/reception/zoned-time";
import { api, json, unwrap } from "@/lib/api";
import { useFormat } from "@/lib/format";
import { useText } from "@/lib/i18n";
import { commonText, enumLabel, enumText } from "@/lib/messages/common";
import { useApiMutation } from "@/lib/query";
import { useAppSession } from "@/lib/session";

import { correctionsText } from "./text";

type Target = "visit" | "booking";

function CorrectionDialog({
	defaultTime,
	name,
	target,
	targetId,
}: {
	defaultTime?: string | null;
	name: string;
	target: Target;
	targetId: string;
}) {
	const t = useText(correctionsText);
	const f = useFormat();
	const { has } = useAppSession();
	const fields = [
		...(has("attendance.correct_entry")
			? [{ label: t.fieldIn, value: "checked_in_at" }]
			: []),
		...(has("attendance.correct_exit")
			? [{ label: t.fieldOut, value: "checked_out_at" }]
			: []),
	];
	const save = useApiMutation({
		invalidate: [["reception"]],
		mutationFn: (values: Record<string, string>) =>
			unwrap(
				api.reception.attendance.corrections.$post(
					{},
					json({
						field: values.field,
						reason: values.reason,
						target,
						targetId,
						value: zonedToIso(values.date, values.time, f.timeZone),
					})
				)
			),
		onSuccess: (result) => {
			if (result.financialPending) {
				toast.info(t.financialPending);
			}
		},
		successMessage: t.corrected,
	});
	if (fields.length === 0) {
		return null;
	}
	const base = defaultTime ? new Date(defaultTime) : new Date();
	return (
		<FormDialog
			onSubmit={(values) => save.mutateAsync(values)}
			title={t.correctTitle(name)}
			trigger={t.correct}
			triggerSize="sm"
			triggerVariant="outline"
		>
			<SelectInput label={t.field} name="field" options={fields} required />
			<div className="grid grid-cols-2 gap-2">
				<TextInput
					defaultValue={f.dayKey(base)}
					label={t.date}
					name="date"
					required
					type="date"
				/>
				<TextInput
					defaultValue={zonedTime(base, f.timeZone)}
					label={t.time}
					name="time"
					required
					type="time"
				/>
			</div>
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

function HistoryButton({
	target,
	targetId,
}: {
	target: Target;
	targetId: string;
}) {
	const t = useText(correctionsText);
	const f = useFormat();
	const [open, setOpen] = useState(false);
	const history = useQuery({
		enabled: open,
		queryFn: () =>
			unwrap(
				api.reception.attendance.corrections.$get({
					query:
						target === "visit"
							? { visitId: targetId }
							: { bookingId: targetId },
				})
			),
		queryKey: ["reception", "corrections", target, targetId],
	});
	return (
		<div>
			<Button
				onClick={() => setOpen((value) => !value)}
				size="sm"
				variant="ghost"
			>
				{t.history}
			</Button>
			{open ? (
				<div className="mt-1 text-xs">
					<QueryView
						empty={t.noHistory}
						isEmpty={(data) => data.items.length === 0}
						query={history}
						rows={1}
					>
						{(data) => (
							<ul className="space-y-1">
								{data.items.map((item) => (
									<li key={item.id}>
										{item.field === "checked_in_at" ? t.fieldIn : t.fieldOut}:{" "}
										{t.oldNew(
											f.dateTime(item.oldValue),
											f.dateTime(item.newValue)
										)}{" "}
										· {item.reason}
									</li>
								))}
							</ul>
						)}
					</QueryView>
				</div>
			) : null}
		</div>
	);
}

function VisitsTable({ from, to }: { from: string; to: string }) {
	const t = useText(correctionsText);
	const c = useText(commonText);
	const f = useFormat();
	const visits = useQuery({
		queryFn: () =>
			unwrap(api.reception.visits.$get({ query: { from, limit: "200", to } })),
		queryKey: ["reception", "visits", from, to],
	});
	return (
		<QueryView
			empty={t.noVisits}
			isEmpty={(data) => data.items.length === 0}
			query={visits}
		>
			{(data) => (
				<TableWrap>
					<Table>
						<TableHeader>
							<TableRow>
								<TableHead>{t.person}</TableHead>
								<TableHead>{t.in}</TableHead>
								<TableHead>{t.out}</TableHead>
								<TableHead>{c.actions}</TableHead>
							</TableRow>
						</TableHeader>
						<TableBody>
							{data.items.map((visit) => {
								const name = visit.personName ?? c.none;
								return (
									<TableRow data-visit={visit.id} key={visit.id}>
										<TableCell className="font-medium">
											{name}{" "}
											<span className="text-muted-foreground text-xs">
												{visit.userId ? t.member : t.guest}
											</span>
										</TableCell>
										<TableCell>{f.time(visit.checkedInAt)}</TableCell>
										<TableCell>
											{visit.checkedOutAt ? (
												f.time(visit.checkedOutAt)
											) : (
												<StatusBadge
													tone={visit.reviewFlaggedAt ? "danger" : "info"}
												>
													{visit.reviewFlaggedAt ? t.flagged : t.open}
												</StatusBadge>
											)}
										</TableCell>
										<TableCell>
											<div className="flex flex-wrap items-start gap-1">
												<CorrectionDialog
													defaultTime={visit.checkedOutAt ?? visit.checkedInAt}
													name={name}
													target="visit"
													targetId={visit.id}
												/>
												<HistoryButton target="visit" targetId={visit.id} />
											</div>
										</TableCell>
									</TableRow>
								);
							})}
						</TableBody>
					</Table>
				</TableWrap>
			)}
		</QueryView>
	);
}

function BookingsTable({ from, to }: { from: string; to: string }) {
	const t = useText(correctionsText);
	const c = useText(commonText);
	const e = useText(enumText);
	const f = useFormat();
	const bookings = useQuery({
		queryFn: () => unwrap(api.reception.bookings.$get({ query: { from, to } })),
		queryKey: ["reception", "bookings", "corrections", from, to],
		select: (data) => ({
			items: data.items.filter(
				(item) => item.status === "checked_in" || item.status === "completed"
			),
		}),
	});
	return (
		<QueryView
			empty={t.noBookings}
			isEmpty={(data) => data.items.length === 0}
			query={bookings}
		>
			{(data) => (
				<TableWrap>
					<Table>
						<TableHeader>
							<TableRow>
								<TableHead>{t.person}</TableHead>
								<TableHead>{t.bookings}</TableHead>
								<TableHead>{c.status}</TableHead>
								<TableHead>{c.actions}</TableHead>
							</TableRow>
						</TableHeader>
						<TableBody>
							{data.items.map((booking) => {
								const name = booking.personName ?? c.none;
								return (
									<TableRow key={booking.id}>
										<TableCell className="font-medium">{name}</TableCell>
										<TableCell>
											{booking.spaceCode} · {f.time(booking.startsAt)} –{" "}
											{f.time(booking.endsAt)}
										</TableCell>
										<TableCell>
											{enumLabel(e, "booking", booking.status)}
										</TableCell>
										<TableCell>
											<div className="flex flex-wrap items-start gap-1">
												<CorrectionDialog
													defaultTime={booking.endsAt}
													name={name}
													target="booking"
													targetId={booking.id}
												/>
												<HistoryButton target="booking" targetId={booking.id} />
											</div>
										</TableCell>
									</TableRow>
								);
							})}
						</TableBody>
					</Table>
				</TableWrap>
			)}
		</QueryView>
	);
}

function PendingFinancial() {
	const t = useText(correctionsText);
	const f = useFormat();
	const pending = useQuery({
		queryFn: () =>
			unwrap(api.reception.attendance.corrections["pending-financial"].$get()),
		queryKey: ["reception", "corrections", "pending-financial"],
	});
	const apply = useApiMutation({
		invalidate: [["reception"]],
		mutationFn: (id: number) =>
			unwrap(
				api.reception.attendance.corrections[":id"]["apply-financial"].$post({
					param: { id: String(id) },
				})
			),
		successMessage: t.applied,
	});
	return (
		<Section title={t.pendingTitle}>
			<QueryView
				empty={t.noPending}
				isEmpty={(data) => data.items.length === 0}
				query={pending}
			>
				{(data) => (
					<ul className="divide-y text-sm">
						{data.items.map((item) => (
							<li
								className="flex flex-wrap items-center gap-2 py-2"
								key={item.id}
							>
								<span>
									{item.field === "checked_in_at" ? t.fieldIn : t.fieldOut}:{" "}
									{t.oldNew(
										f.dateTime(item.oldValue),
										f.dateTime(item.newValue)
									)}
								</span>
								<span className="text-muted-foreground">{item.reason}</span>
								<span>
									{t.delta}: {f.money(item.financialDeltaDirham)}
								</span>
								<Button
									className="ms-auto"
									disabled={apply.isPending}
									onClick={() => apply.mutate(item.id)}
									size="sm"
								>
									{t.applyFinancial}
								</Button>
							</li>
						))}
					</ul>
				)}
			</QueryView>
		</Section>
	);
}

function OfflineReview() {
	const t = useText(correctionsText);
	const r = useText(receptionText);
	const f = useFormat();
	const queue = useQuery({
		queryFn: () =>
			unwrap(api.reception.offline.$get({ query: { status: "review" } })),
		queryKey: ["reception", "offline", "review"],
	});
	const resolve = useApiMutation({
		invalidate: [["reception"]],
		mutationFn: (input: { id: string; values: Record<string, string> }) =>
			unwrap(
				api.reception.offline[":id"].resolve.$post(
					{ param: { id: input.id } },
					json({
						action: input.values.action,
						resolution: input.values.resolution,
					})
				)
			),
		successMessage: t.resolved,
	});
	return (
		<Section description={t.offlineHelp} title={t.offlineTitle}>
			<QueryView
				empty={t.noOffline}
				isEmpty={(data) => data.items.length === 0}
				query={queue}
			>
				{(data) => (
					<ul className="divide-y text-sm" data-testid="offline-review">
						{data.items.map((item) => (
							<li
								className="flex flex-wrap items-center gap-2 py-2"
								key={item.id}
							>
								<StatusBadge tone="warning">
									{item.kind === "entry" ? r.entry : r.exit}
								</StatusBadge>
								<span>{item.userId ? t.member : t.guest}</span>
								<span>
									{t.occurred}: {f.dateTime(item.occurredAt)}
								</span>
								<span className="text-muted-foreground">
									{t.reviewReason}: {item.reviewReason}
								</span>
								<span className="ms-auto">
									<FormDialog
										onSubmit={(values) =>
											resolve.mutateAsync({ id: item.id, values })
										}
										title={t.resolveTitle}
										trigger={t.resolve}
										triggerSize="sm"
									>
										<SelectInput
											label={t.action}
											name="action"
											options={[
												{ label: t.apply, value: "apply" },
												{ label: t.reject, value: "reject" },
											]}
											required
										/>
										<TextInput
											label={t.resolution}
											maxLength={500}
											minLength={3}
											name="resolution"
											required
										/>
									</FormDialog>
								</span>
							</li>
						))}
					</ul>
				)}
			</QueryView>
		</Section>
	);
}

export default function ReceptionCorrections() {
	const t = useText(correctionsText);
	const f = useFormat();
	const { has } = useAppSession();
	const [date, setDate] = useState(() => f.dayKey(new Date()));
	const [tab, setTab] = useState<Target>("visit");
	const { from, to } = dayRange(date, 1, f.timeZone);
	return (
		<div>
			<PageHeader description={t.description} title={t.title} />
			<Section>
				<div className="mb-3 flex flex-wrap items-end gap-3">
					<div className="w-48">
						<TextInput
							label={t.date}
							onChange={(event) =>
								setDate(event.target.value || f.dayKey(new Date()))
							}
							type="date"
							value={date}
						/>
					</div>
					<div className="flex gap-1" role="tablist">
						{(["visit", "booking"] as const).map((value) => (
							<Button
								aria-selected={tab === value}
								key={value}
								onClick={() => setTab(value)}
								role="tab"
								size="sm"
								variant={tab === value ? "default" : "outline"}
							>
								{value === "visit" ? t.visits : t.bookings}
							</Button>
						))}
					</div>
				</div>
				{tab === "visit" ? (
					<VisitsTable from={from} to={to} />
				) : (
					<BookingsTable from={from} to={to} />
				)}
			</Section>
			{has("charge.adjust") ? <PendingFinancial /> : null}
			{has("attendance.review") ? <OfflineReview /> : null}
		</div>
	);
}
