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
import { useInfiniteQuery } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";

import {
	formValues,
	PageHeader,
	QueryView,
	TableWrap,
	TextInput,
} from "@/components/app/ui";
import { api, unwrap } from "@/lib/api";
import { useFormat } from "@/lib/format";
import { useText } from "@/lib/i18n";
import { commonText } from "@/lib/messages/common";

import { auditText } from "./text";

interface Filters {
	action?: string;
	entityType?: string;
}

const compact = (data: unknown) =>
	data === null || data === undefined ? "" : JSON.stringify(data);

export default function AdminAuditPage() {
	const t = useText(auditText);
	const c = useText(commonText);
	const f = useFormat();
	const [filters, setFilters] = useState<Filters>({});
	const list = useInfiniteQuery({
		getNextPageParam: (page: { nextBefore: number | null }) =>
			page.nextBefore ?? undefined,
		initialPageParam: 0,
		queryFn: ({ pageParam }) => {
			// The route reads its query itself, so the client does not type it.
			const args = {
				query: {
					...filters,
					before: pageParam ? String(pageParam) : undefined,
					limit: "100",
				},
			};
			return unwrap(api.admin.audit.$get(args));
		},
		queryKey: ["admin", "audit", filters],
	});
	const onSubmit = (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		setFilters(formValues(event.currentTarget));
	};
	const rows = list.data?.pages.flatMap((page) => page.items) ?? [];
	return (
		<div>
			<PageHeader description={t.description} title={t.title} />
			<form
				className="mb-4 grid items-end gap-3 sm:grid-cols-[1fr_1fr_auto_auto]"
				onSubmit={onSubmit}
			>
				<TextInput
					defaultValue={filters.action}
					label={t.action}
					name="action"
					placeholder={t.actionHint}
				/>
				<TextInput
					defaultValue={filters.entityType}
					label={t.entityType}
					name="entityType"
					placeholder={t.entityHint}
				/>
				<Button type="submit">{t.filter}</Button>
				<Button
					onClick={(event) => {
						event.currentTarget.form?.reset();
						setFilters({});
					}}
					type="button"
					variant="outline"
				>
					{t.clear}
				</Button>
			</form>
			<QueryView
				empty={t.empty}
				isEmpty={(data) => data.items.length === 0}
				query={{ ...list, data: list.data ? { items: rows } : undefined }}
			>
				{(data) => (
					<>
						<TableWrap>
							<Table>
								<TableHeader>
									<TableRow>
										<TableHead>{t.time}</TableHead>
										<TableHead>{t.action}</TableHead>
										<TableHead>{t.actor}</TableHead>
										<TableHead>{t.entity}</TableHead>
										<TableHead>{t.ip}</TableHead>
										<TableHead>{t.data}</TableHead>
									</TableRow>
								</TableHeader>
								<TableBody>
									{data.items.map((row) => (
										<TableRow key={row.id}>
											<TableCell>{f.dateTime(row.createdAt)}</TableCell>
											<TableCell className="font-mono text-xs" dir="ltr">
												{row.action}
											</TableCell>
											<TableCell>{row.actorName ?? t.system}</TableCell>
											<TableCell className="font-mono text-xs" dir="ltr">
												{row.entityType}
												{row.entityId ? ` · ${row.entityId.slice(0, 8)}` : ""}
											</TableCell>
											<TableCell className="font-mono text-xs" dir="ltr">
												{row.ipAddress ?? c.none}
											</TableCell>
											<TableCell
												className="max-w-80 truncate font-mono text-xs"
												dir="ltr"
												title={compact(row.data)}
											>
												{compact(row.data)}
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
