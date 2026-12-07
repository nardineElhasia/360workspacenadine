"use client";

import { Button } from "@360workspacenadine/ui/components/button";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";

import {
	ConfirmButton,
	ErrorNotice,
	LoadingBlock,
	PageHeader,
	QueryView,
	Section,
	StatusBadge,
	TextInput,
} from "@/components/app/ui";
import {
	cryptoSupported,
	forgetDeviceKey,
	generateDeviceKey,
	loadDeviceKey,
	type StoredDeviceKey,
	saveDeviceKey,
} from "@/components/member/device-key";
import { QrCodePanel } from "@/components/member/qr-code-panel";
import { api, json, unwrap } from "@/lib/api";
import { useFormat } from "@/lib/format";
import { useText } from "@/lib/i18n";
import { enumLabel, enumText } from "@/lib/messages/common";
import { useApiMutation, useErrorText } from "@/lib/query";
import { useAppSession } from "@/lib/session";

import { qrText } from "./text";

const DEVICE_TONE = {
	active: "success",
	pending: "warning",
	revoked: "neutral",
} as const;

export default function QrPage() {
	const t = useText(qrText);
	const { me } = useAppSession();
	const supported = cryptoSupported();
	const devices = useQuery({
		queryFn: () => unwrap(api.me.devices.$get()),
		queryKey: ["me", "devices"],
		refetchInterval: (query) =>
			query.state.data?.items.some((item) => item.status === "pending")
				? 15_000
				: false,
	});
	const localKey = useQuery({
		enabled: supported,
		queryFn: () => loadDeviceKey(me.id),
		queryKey: ["me", "device-key", me.id],
		staleTime: Number.POSITIVE_INFINITY,
	});

	const here = devices.data?.items.find(
		(item) => item.id === localKey.data?.deviceId
	);

	return (
		<div>
			<PageHeader description={t.description} title={t.title} />
			<div className="grid gap-4 lg:grid-cols-2">
				<Section title={t.code}>
					{supported ? (
						<CodeArea
							deviceStatus={here?.status}
							devicesLoaded={devices.data !== undefined}
							error={devices.error ?? localKey.error}
							localKey={localKey.data}
							localLoaded={localKey.data !== undefined}
						/>
					) : (
						<p className="text-destructive text-sm" role="alert">
							{t.unsupported}
						</p>
					)}
					<p className="mt-3 text-muted-foreground text-xs">{t.manualEntry}</p>
				</Section>
				<DeviceList currentId={localKey.data?.deviceId} query={devices} />
			</div>
		</div>
	);
}

function CodeArea({
	deviceStatus,
	devicesLoaded,
	error,
	localKey,
	localLoaded,
}: {
	deviceStatus: "pending" | "active" | "revoked" | undefined;
	devicesLoaded: boolean;
	error: unknown;
	localKey: StoredDeviceKey | null | undefined;
	localLoaded: boolean;
}) {
	const t = useText(qrText);
	if (error) {
		return <ErrorNotice error={error} />;
	}
	if (!(devicesLoaded && localLoaded)) {
		return <LoadingBlock rows={3} />;
	}
	if (!localKey) {
		return <EnrollForm />;
	}
	if (deviceStatus === "active") {
		return <QrCodePanel deviceKey={localKey} />;
	}
	if (deviceStatus === "pending") {
		return (
			<p className="text-sm" data-testid="device-pending" role="status">
				{t.pending}
			</p>
		);
	}
	return (
		<div className="space-y-3">
			<p className="text-sm" role="status">
				{deviceStatus === "revoked" ? t.revokedHere : t.missingHere}
			</p>
			<EnrollForm />
		</div>
	);
}

function EnrollForm() {
	const t = useText(qrText);
	const errorText = useErrorText();
	const client = useQueryClient();
	const { me } = useAppSession();
	const [pending, setPending] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		if (pending) {
			return;
		}
		const label =
			String(new FormData(event.currentTarget).get("label") ?? "").trim() ||
			t.labelDefault;
		setPending(true);
		setError(null);
		try {
			const { privateKey, publicJwk } = await generateDeviceKey();
			const device = await unwrap(
				api.me.devices.$post({}, json({ label, publicKeyJwk: publicJwk }))
			);
			if (!device) {
				throw new Error("Enrollment returned no device");
			}
			await forgetDeviceKey(me.id);
			await saveDeviceKey({ deviceId: device.id, privateKey, userId: me.id });
			toast.success(t.enrolled);
			await client.invalidateQueries({ queryKey: ["me", "device-key", me.id] });
			await client.invalidateQueries({ queryKey: ["me", "devices"] });
		} catch (failure) {
			setError(errorText(failure));
		} finally {
			setPending(false);
		}
	};

	return (
		<form className="grid gap-3" data-testid="enroll-form" onSubmit={onSubmit}>
			<h3 className="font-medium text-sm">{t.enrollTitle}</h3>
			<p className="text-muted-foreground text-sm">{t.enrollBody}</p>
			<TextInput
				defaultValue={t.labelDefault}
				label={t.label}
				maxLength={60}
				name="label"
				required
			/>
			{error ? (
				<p className="text-destructive text-sm" role="alert">
					{error}
				</p>
			) : null}
			<Button aria-busy={pending} disabled={pending} type="submit">
				{t.enroll}
			</Button>
		</form>
	);
}

function DeviceList({
	currentId,
	query,
}: {
	currentId: string | undefined;
	query: Parameters<
		typeof QueryView<Awaited<ReturnType<typeof fetchDevices>>>
	>[0]["query"];
}) {
	const t = useText(qrText);
	const e = useText(enumText);
	const f = useFormat();
	const revoke = useApiMutation({
		invalidate: [["me", "devices"]],
		mutationFn: (id: string) =>
			unwrap(api.me.devices[":id"].revoke.$post({ param: { id } })),
		successMessage: t.revoked,
	});
	return (
		<Section title={t.devices}>
			<QueryView
				empty={t.noDevices}
				isEmpty={(data) => data.items.length === 0}
				query={query}
			>
				{({ items }) => (
					<ul className="space-y-2">
						{items.map((device) => (
							<li
								className="flex flex-wrap items-start justify-between gap-2 border p-3 text-sm"
								key={device.id}
							>
								<div className="space-y-1">
									<div className="flex flex-wrap items-center gap-2">
										<span className="font-medium">{device.label}</span>
										<StatusBadge tone={DEVICE_TONE[device.status]}>
											{enumLabel(e, "device", device.status)}
										</StatusBadge>
										{device.id === currentId ? (
											<StatusBadge tone="info">{t.thisDevice}</StatusBadge>
										) : null}
									</div>
									<p className="text-muted-foreground text-xs">
										{t.registered(f.date(device.createdAt))}
										{device.lastUsedAt
											? ` · ${t.lastUsed(f.dateTime(device.lastUsedAt))}`
											: ""}
									</p>
								</div>
								{device.status === "active" ? (
									<ConfirmButton
										body={t.revokeBody}
										disabled={revoke.isPending}
										label={t.revoke}
										onConfirm={() => revoke.mutate(device.id)}
										title={t.revokeTitle}
										variant="destructive"
									/>
								) : null}
							</li>
						))}
					</ul>
				)}
			</QueryView>
		</Section>
	);
}

const fetchDevices = () => unwrap(api.me.devices.$get());
