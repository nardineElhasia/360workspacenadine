"use client";

import { Button } from "@360workspacenadine/ui/components/button";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useState } from "react";

import { PageHeader, QueryView, StatusBadge } from "@/components/app/ui";
import { api, unwrap } from "@/lib/api";
import { useFormat } from "@/lib/format";
import { useText } from "@/lib/i18n";
import { commonText } from "@/lib/messages/common";
import { useApiMutation } from "@/lib/query";

import { notificationsText } from "./text";

const PAGE_SIZE = 50;
const NOTIFICATION_KEYS = [["me", "notifications"]] as const;

/** Simple scalar details from the notification payload (e.g. reason, amounts are shown as-is). */
function detailEntries(data: unknown): [string, string][] {
	if (!data || typeof data !== "object") {
		return [];
	}
	return Object.entries(data as Record<string, unknown>)
		.filter(
			([, value]) => typeof value === "string" || typeof value === "number"
		)
		.slice(0, 4)
		.map(([key, value]) => [key, String(value)]);
}

export default function NotificationsPage() {
	const t = useText(notificationsText);
	const c = useText(commonText);
	const f = useFormat();
	const [unreadOnly, setUnreadOnly] = useState(false);

	const list = useInfiniteQuery({
		getNextPageParam: (page: { items: { createdAt: string }[] }) =>
			page.items.length === PAGE_SIZE
				? page.items.at(-1)?.createdAt
				: undefined,
		initialPageParam: "",
		queryFn: ({ pageParam }) =>
			unwrap(
				api.me.notifications.$get({
					query: {
						before: pageParam || undefined,
						unread: unreadOnly ? "true" : undefined,
					},
				})
			),
		queryKey: ["me", "notifications", "list", unreadOnly],
	});

	const markRead = useApiMutation({
		invalidate: NOTIFICATION_KEYS,
		mutationFn: (id: string) =>
			unwrap(api.me.notifications[":id"].read.$post({ param: { id } })),
		successMessage: false,
	});

	const items = list.data?.pages.flatMap((page) => page.items);
	const unreadIds =
		items?.filter((item) => !item.readAt).map((item) => item.id) ?? [];

	const markAll = useApiMutation({
		invalidate: NOTIFICATION_KEYS,
		mutationFn: async (ids: string[]) => {
			for (const id of ids) {
				// biome-ignore lint/performance/noAwaitInLoops: one request per notification, in order.
				await unwrap(api.me.notifications[":id"].read.$post({ param: { id } }));
			}
		},
		successMessage: t.allRead,
	});

	const typeLabel = (type: string) => {
		const known = (t as Record<string, unknown>)[`type_${type}`];
		return typeof known === "string" ? known : type;
	};

	return (
		<div>
			<PageHeader
				actions={
					<>
						<label
							className="flex items-center gap-2 text-sm"
							htmlFor="unread-only"
						>
							<input
								checked={unreadOnly}
								className="size-4"
								id="unread-only"
								onChange={(event) => setUnreadOnly(event.target.checked)}
								type="checkbox"
							/>
							{t.unreadOnly}
						</label>
						<Button
							disabled={unreadIds.length === 0 || markAll.isPending}
							onClick={() => markAll.mutate(unreadIds)}
							size="sm"
							variant="outline"
						>
							{t.markAllRead}
						</Button>
					</>
				}
				description={t.description}
				title={t.title}
			/>
			<QueryView
				empty={unreadOnly ? t.emptyUnread : t.empty}
				isEmpty={(data) => data.length === 0}
				query={{ ...list, data: items }}
			>
				{(data) => (
					<>
						<ul className="space-y-2" data-testid="notification-list">
							{data.map((item) => (
								<li
									className="flex flex-wrap items-start justify-between gap-2 border p-3 text-sm"
									data-read={item.readAt ? "true" : "false"}
									key={item.id}
								>
									<div className="min-w-0 space-y-1">
										<div className="flex flex-wrap items-center gap-2">
											<span className="font-medium">
												{typeLabel(item.type)}
											</span>
											<StatusBadge tone={item.readAt ? "neutral" : "info"}>
												{item.readAt ? t.read : t.unread}
											</StatusBadge>
										</div>
										<p className="text-muted-foreground text-xs">
											{f.dateTime(item.createdAt)}
										</p>
										{detailEntries(item.data).map(([key, value]) => (
											<p className="text-muted-foreground text-xs" key={key}>
												{`${key === "reason" ? t.reasonLabel : key}: ${value}`}
											</p>
										))}
									</div>
									{item.readAt ? null : (
										<Button
											disabled={markRead.isPending}
											onClick={() => markRead.mutate(item.id)}
											size="sm"
											variant="outline"
										>
											{t.markRead}
										</Button>
									)}
								</li>
							))}
						</ul>
						{list.hasNextPage ? (
							<Button
								className="mt-3"
								disabled={list.isFetchingNextPage}
								onClick={() => list.fetchNextPage()}
								variant="outline"
							>
								{list.isFetchingNextPage ? c.loading : t.older}
							</Button>
						) : null}
					</>
				)}
			</QueryView>
		</div>
	);
}
