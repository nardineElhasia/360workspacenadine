"use client";

import { Button } from "@360workspacenadine/ui/components/button";
import {
	Dialog,
	DialogContent,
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
import { Info } from "lucide-react";

import {
	PageHeader,
	QueryView,
	Section,
	StatCard,
	StatusBadge,
	TableWrap,
} from "@/components/app/ui";
import { api, unwrap } from "@/lib/api";
import { useFormat } from "@/lib/format";
import { useText } from "@/lib/i18n";
import { enumLabel, enumText } from "@/lib/messages/common";

import { chargesText } from "./text";

export default function MyChargesPage() {
	const t = useText(chargesText);
	const e = useText(enumText);
	const f = useFormat();
	const charges = useQuery({
		queryFn: () => unwrap(api.me.charges.$get()),
		queryKey: ["me", "charges"],
	});

	return (
		<div>
			<PageHeader description={t.description} title={t.title} />
			<p className="mb-4 flex items-start gap-2 border bg-muted/40 p-3 text-sm">
				<Info aria-hidden className="mt-0.5 size-4 shrink-0" />
				{t.payAtReception}
			</p>
			<QueryView query={charges}>
				{({ items, standing }) => (
					<>
						<div className="mb-4 grid grid-cols-2 gap-3">
							<StatCard
								label={t.outstanding}
								tone={standing.outstandingDirham > 0 ? "warning" : undefined}
								value={f.money(standing.outstandingDirham)}
							/>
							<StatCard
								hint={t.grace(standing.policy.graceDays)}
								label={t.overdue}
								tone={standing.overdueDirham > 0 ? "danger" : undefined}
								value={f.money(standing.overdueDirham)}
							/>
						</div>
						<div
							className="mb-4 space-y-1 text-sm"
							data-testid="standing"
							role="status"
						>
							{standing.warning ? (
								<p className="text-amber-700 dark:text-amber-300">
									{t.warning}
								</p>
							) : null}
							{standing.restrictions.bookings ? (
								<p className="text-destructive">{t.restrictedBookings}</p>
							) : null}
							{standing.restrictions.entry ? (
								<p className="text-destructive">{t.restrictedEntry}</p>
							) : null}
							{standing.exempt ? (
								<p>
									{standing.exemptUntil
										? t.exemptUntil(f.date(standing.exemptUntil))
										: t.exempt}
								</p>
							) : null}
							<p className="text-muted-foreground">{t.exitAlways}</p>
						</div>
						<Section title={t.charges}>
							{items.length === 0 ? (
								<p className="text-muted-foreground text-sm" data-state="empty">
									{t.noCharges}
								</p>
							) : (
								<TableWrap>
									<Table>
										<TableHeader>
											<TableRow>
												<TableHead>{t.date}</TableHead>
												<TableHead>{t.kind}</TableHead>
												<TableHead>{t.descriptionCol}</TableHead>
												<TableHead>{t.due}</TableHead>
												<TableHead>{t.paid}</TableHead>
												<TableHead>{t.remaining}</TableHead>
												<TableHead />
											</TableRow>
										</TableHeader>
										<TableBody>
											{items.map((charge) => {
												const remaining = charge.dueDirham - charge.paidDirham;
												const inReview =
													charge.requiresReview && !charge.approvedAt;
												return (
													<TableRow key={charge.id}>
														<TableCell>{f.date(charge.createdAt)}</TableCell>
														<TableCell>
															{enumLabel(e, "charge", charge.kind)}
														</TableCell>
														<TableCell className="max-w-56 truncate">
															{charge.description}
														</TableCell>
														<TableCell>{f.money(charge.dueDirham)}</TableCell>
														<TableCell>{f.money(charge.paidDirham)}</TableCell>
														<TableCell>
															<StatusBadge
																tone={remaining > 0 ? "warning" : "success"}
															>
																{remaining > 0 ? f.money(remaining) : t.settled}
															</StatusBadge>
															{inReview ? (
																<span className="ms-1">
																	<StatusBadge tone="info">
																		{t.inReview}
																	</StatusBadge>
																</span>
															) : null}
														</TableCell>
														<TableCell>
															<ChargeDetail id={charge.id} />
														</TableCell>
													</TableRow>
												);
											})}
										</TableBody>
									</Table>
								</TableWrap>
							)}
						</Section>
					</>
				)}
			</QueryView>
		</div>
	);
}

function ChargeDetail({ id }: { id: string }) {
	const t = useText(chargesText);
	const f = useFormat();
	const detail = useQuery({
		enabled: false,
		queryFn: () => unwrap(api.me.charges[":id"].$get({ param: { id } })),
		queryKey: ["me", "charges", id],
	});
	return (
		<Dialog onOpenChange={(open) => (open ? detail.refetch() : undefined)}>
			<DialogTrigger render={<Button size="sm" variant="outline" />}>
				{t.view}
			</DialogTrigger>
			<DialogContent className="sm:max-w-lg">
				<DialogHeader>
					<DialogTitle>{t.detailTitle}</DialogTitle>
				</DialogHeader>
				<QueryView query={detail}>
					{(charge) => (
						<div className="space-y-3 text-sm">
							<p>{charge.description}</p>
							<dl className="grid grid-cols-2 gap-1">
								<dt className="text-muted-foreground">{t.amount}</dt>
								<dd>{f.money(charge.amountDirham)}</dd>
								<dt className="text-muted-foreground">{t.due}</dt>
								<dd>{f.money(charge.dueDirham)}</dd>
								<dt className="text-muted-foreground">{t.paid}</dt>
								<dd>{f.money(charge.paidDirham)}</dd>
							</dl>
							{charge.discountDirham > 0 ? (
								<p>{t.discountTotal(f.money(charge.discountDirham))}</p>
							) : null}
							{charge.requiresReview && !charge.approvedAt ? (
								<p className="text-muted-foreground">{t.reviewNote}</p>
							) : null}
							<h3 className="font-medium">{t.adjustments}</h3>
							{charge.adjustments.length === 0 ? (
								<p className="text-muted-foreground">{t.noAdjustments}</p>
							) : (
								<ul className="space-y-1">
									{charge.adjustments.map((adjustment) => (
										<li
											className="flex justify-between gap-2"
											key={adjustment.id}
										>
											<span>
												{
													(t as Record<string, unknown>)[
														`adj_${adjustment.kind}`
													] as string
												}
												{adjustment.reason ? ` — ${adjustment.reason}` : ""}
											</span>
											<span dir="ltr">{f.money(adjustment.deltaDirham)}</span>
										</li>
									))}
								</ul>
							)}
							<h3 className="font-medium">{t.payments}</h3>
							{charge.payments.length === 0 ? (
								<p className="text-muted-foreground">{t.noPayments}</p>
							) : (
								<ul className="space-y-1">
									{charge.payments.map((payment) => (
										<li className="flex justify-between gap-2" key={payment.id}>
											<span>
												{payment.kind === "refund" ? t.refund : t.payment} ·{" "}
												{f.dateTime(payment.createdAt)}
											</span>
											<span>{f.money(payment.amountDirham)}</span>
										</li>
									))}
								</ul>
							)}
						</div>
					)}
				</QueryView>
			</DialogContent>
		</Dialog>
	);
}
