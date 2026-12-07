"use client";

import { Button } from "@360workspacenadine/ui/components/button";
import { RefreshCw } from "lucide-react";

import {
	EmptyNotice,
	ErrorNotice,
	LinkButton,
	PageHeader,
	Section,
	StatusBadge,
} from "@/components/app/ui";
import { receptionText } from "@/components/reception/text";
import {
	useOfflineSync,
	useQueuedOperations,
} from "@/components/reception/use-offline-sync";
import { ApiError } from "@/lib/api";
import { useFormat } from "@/lib/format";
import { useText } from "@/lib/i18n";
import { useAppSession } from "@/lib/session";
import { useOnline } from "@/lib/use-online";

import { offlineText } from "./text";

const SERVER_ERROR = 500;
const STATUS_TONE = {
	applied: "success",
	rejected: "danger",
	review: "warning",
} as const;

export default function ReceptionOffline() {
	const t = useText(offlineText);
	const r = useText(receptionText);
	const f = useFormat();
	const online = useOnline();
	const { has } = useAppSession();
	const items = useQueuedOperations();
	const { deviceKey, error, outcomes, sync, syncing } = useOfflineSync();
	const transient =
		error instanceof ApiError &&
		(error.isNetwork || error.status >= SERVER_ERROR);
	const statusLabel = {
		applied: t.applied,
		rejected: t.rejected,
		review: t.review,
	};

	return (
		<div>
			<PageHeader
				actions={
					<Button
						aria-busy={syncing}
						data-testid="sync-now"
						disabled={!(deviceKey && online) || syncing || items.length === 0}
						onClick={() => {
							sync().catch(() => undefined);
						}}
					>
						<RefreshCw aria-hidden />
						{syncing ? t.syncing : t.syncNow}
					</Button>
				}
				description={t.description}
				title={t.title}
			/>
			<p className="mb-3 text-muted-foreground text-sm">{t.rules}</p>
			{deviceKey ? null : (
				<div className="mb-3 flex flex-wrap items-center gap-2 border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
					<span>{t.needsKey}</span>
					<LinkButton href="/reception" size="sm" variant="outline">
						{t.setKey}
					</LinkButton>
				</div>
			)}
			{online ? null : <p className="mb-3 text-sm">{t.offlineNow}</p>}
			{error ? (
				<div className="mb-3 space-y-1">
					<ErrorNotice error={error} />
					<p className="text-muted-foreground text-xs">
						{transient ? t.retrying : t.needsScanner}
					</p>
				</div>
			) : null}
			<Section title={`${t.queueTitle} (${items.length})`}>
				{items.length === 0 ? (
					<EmptyNotice>{t.empty}</EmptyNotice>
				) : (
					<ul className="divide-y text-sm" data-testid="offline-queue">
						{items.map((item) => (
							<li
								className="flex flex-wrap items-center gap-2 py-2"
								key={item.id}
							>
								<StatusBadge tone="info">
									{item.kind === "entry" ? r.entry : r.exit}
								</StatusBadge>
								<span className="font-medium">{item.label}</span>
								<span className="text-muted-foreground">
									{item.userId ? r.member : r.guest} · {t.occurred}:{" "}
									{f.dateTime(item.occurredAt)}
								</span>
							</li>
						))}
					</ul>
				)}
			</Section>
			{outcomes.length > 0 ? (
				<Section
					actions={
						has("attendance.review") ? (
							<LinkButton
								href="/reception/corrections"
								size="sm"
								variant="outline"
							>
								{t.reviewLink}
							</LinkButton>
						) : null
					}
					title={t.resultsTitle}
				>
					<ul className="divide-y text-sm" data-testid="sync-results">
						{outcomes.map((outcome) => (
							<li
								className="flex flex-wrap items-center gap-2 py-2"
								key={outcome.id}
							>
								<StatusBadge tone={STATUS_TONE[outcome.status]}>
									{statusLabel[outcome.status]}
								</StatusBadge>
								{outcome.duplicate ? (
									<StatusBadge>{t.duplicate}</StatusBadge>
								) : null}
								<span className="font-medium">{outcome.label}</span>
								{outcome.reviewReason ? (
									<span className="text-muted-foreground">
										{outcome.reviewReason}
									</span>
								) : null}
							</li>
						))}
					</ul>
				</Section>
			) : null}
		</div>
	);
}
