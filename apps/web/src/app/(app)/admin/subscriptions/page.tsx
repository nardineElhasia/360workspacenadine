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
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense } from "react";

import { dayStartIso, MemberPicker } from "@/components/admin/shared";
import {
	FormDialog,
	LoadingBlock,
	NativeSelect,
	PageHeader,
	QueryView,
	SelectInput,
	StatusBadge,
	TableWrap,
	TextInput,
} from "@/components/app/ui";
import { api, json, unwrap } from "@/lib/api";
import { useFormat } from "@/lib/format";
import { useLocalName, useText } from "@/lib/i18n";
import { commonText, enumLabel, enumText } from "@/lib/messages/common";
import { useApiMutation } from "@/lib/query";
import { useAppSession } from "@/lib/session";

import { SubscriptionDetail, subscriptionsKey } from "./detail";
import { subscriptionsText } from "./text";

const STATUSES = [
	"pending_payment",
	"active",
	"suspended",
	"expired",
	"cancelled",
] as const;
type Status = (typeof STATUSES)[number];

const STATUS_TONE = {
	active: "success",
	cancelled: "neutral",
	expired: "neutral",
	pending_payment: "warning",
	suspended: "danger",
} as const;

const isStatus = (value: string | null): value is Status =>
	STATUSES.includes(value as Status);

function CreateSubscription() {
	const t = useText(subscriptionsText);
	const localName = useLocalName();
	const f = useFormat();
	const plans = useQuery({
		queryFn: () => unwrap(api.plans.$get({ query: {} })),
		queryKey: ["plans"],
	});
	const create = useApiMutation({
		invalidate: [subscriptionsKey],
		mutationFn: (values: Record<string, string>) =>
			unwrap(
				api.admin.subscriptions.$post(
					{},
					json({
						planId: values.planId,
						startsAt: values.startsAt
							? dayStartIso(values.startsAt)
							: undefined,
						userId: values.userId,
					})
				)
			),
		successMessage: t.created,
	});
	return (
		<FormDialog
			description={t.createHint}
			onSubmit={create.mutateAsync}
			title={t.create}
			trigger={t.create}
		>
			<MemberPicker />
			<SelectInput
				label={t.plan}
				name="planId"
				options={(plans.data?.items ?? []).map((plan) => ({
					label: `${localName(plan)} — ${f.money(plan.priceDirham)}`,
					value: plan.id,
				}))}
				required
			/>
			<TextInput label={t.startsAt} name="startsAt" type="date" />
		</FormDialog>
	);
}

function SubscriptionsList() {
	const t = useText(subscriptionsText);
	const c = useText(commonText);
	const e = useText(enumText);
	const f = useFormat();
	const session = useAppSession();
	const params = useSearchParams();
	const pathname = usePathname();
	// The status filter lives in the URL so a refresh or a shared link keeps the view.
	const initial = params.get("status");
	const status: Status | "" = isStatus(initial) ? initial : "";
	const setStatus = (value: Status | "") => {
		// Start from the live URL: two quick changes must not overwrite each other.
		const next = new URLSearchParams(window.location.search);
		if (value) {
			next.set("status", value);
		} else {
			next.delete("status");
		}
		const query = next.toString();
		// Native history update: synchronous, and Next.js keeps useSearchParams in step.
		window.history.replaceState(
			null,
			"",
			`${pathname}${query ? `?${query}` : ""}`
		);
	};
	const userId = params.get("userId") ?? undefined;
	const list = useInfiniteQuery({
		getNextPageParam: (page: { nextCursor: string | null }) =>
			page.nextCursor ?? undefined,
		initialPageParam: "",
		queryFn: ({ pageParam }) =>
			unwrap(
				api.admin.subscriptions.$get({
					query: {
						cursor: pageParam || undefined,
						limit: "50",
						status: status || undefined,
						userId,
					},
				})
			),
		queryKey: [...subscriptionsKey, "list", status, userId],
	});
	const data = list.data
		? { items: list.data.pages.flatMap((page) => page.items) }
		: undefined;
	return (
		<div>
			<PageHeader
				actions={
					session.can({ subscription: ["manage"] }) ? (
						<CreateSubscription />
					) : null
				}
				description={t.description}
				title={t.title}
			/>
			<label
				className="mb-3 flex items-center gap-2 text-sm"
				htmlFor="filter-status"
			>
				{t.filterStatus}
				<NativeSelect
					className="w-48"
					id="filter-status"
					onChange={(event) => setStatus(event.target.value as Status | "")}
					value={status}
				>
					<option value="">{c.all}</option>
					{STATUSES.map((value) => (
						<option key={value} value={value}>
							{enumLabel(e, "sub", value)}
						</option>
					))}
				</NativeSelect>
			</label>
			<QueryView
				empty={t.empty}
				isEmpty={(value) => value.items.length === 0}
				query={{ ...list, data }}
			>
				{(value) => (
					<>
						<TableWrap>
							<Table>
								<TableHeader>
									<TableRow>
										<TableHead>{t.member}</TableHead>
										<TableHead>{t.plan}</TableHead>
										<TableHead>{t.period}</TableHead>
										<TableHead>{t.price}</TableHead>
										<TableHead>{c.status}</TableHead>
										<TableHead>{c.actions}</TableHead>
									</TableRow>
								</TableHeader>
								<TableBody>
									{value.items.map((row) => (
										<TableRow key={row.id}>
											<TableCell className="font-medium">
												{row.userName}
											</TableCell>
											<TableCell dir="ltr">{row.planCode}</TableCell>
											<TableCell>
												{f.date(row.startsAt)} – {f.date(row.endsAt)}
											</TableCell>
											<TableCell>{f.money(row.priceDirham)}</TableCell>
											<TableCell>
												<StatusBadge tone={STATUS_TONE[row.status]}>
													{enumLabel(e, "sub", row.status)}
												</StatusBadge>
											</TableCell>
											<TableCell>
												<SubscriptionDetail id={row.id} name={row.userName} />
											</TableCell>
										</TableRow>
									))}
								</TableBody>
							</Table>
						</TableWrap>
						{list.hasNextPage ? (
							<Button
								className="mt-3"
								onClick={() => list.fetchNextPage()}
								variant="outline"
							>
								{list.isFetchingNextPage ? c.loading : c.more}
							</Button>
						) : null}
					</>
				)}
			</QueryView>
		</div>
	);
}

export default function AdminSubscriptionsPage() {
	return (
		<Suspense fallback={<LoadingBlock />}>
			<SubscriptionsList />
		</Suspense>
	);
}
