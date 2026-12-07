"use client";

import { Button } from "@360workspacenadine/ui/components/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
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
import { toast } from "sonner";

import { CheckField, intOrNull } from "@/components/admin/shared";
import {
	ConfirmButton,
	FormDialog,
	NativeSelect,
	PageHeader,
	QueryView,
	Section,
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

import { devicesText } from "./text";

type Values = Partial<Record<string, string>>;
type PhoneStatus = "pending" | "active" | "revoked";
const devicesKey = ["admin", "devices"] as const;
const DEVICE_KINDS = [
	"reception_scanner",
	"door",
	"turnstile",
	"simulator",
] as const;
const PHONE_TONE = {
	active: "success",
	pending: "warning",
	revoked: "neutral",
} as const;

const label = (text: Record<string, unknown>, key: string) =>
	(text[key] as string | undefined) ?? key;

function ReplaceSelect({ userId }: { userId: string }) {
	const t = useText(devicesText);
	const active = useQuery({
		queryFn: () =>
			unwrap(
				api.admin.devices["subscriber-devices"].$get({
					query: { status: "active", userId },
				})
			),
		queryKey: [...devicesKey, "phones", "active", userId],
	});
	return (
		<SelectInput
			label={t.replaces}
			name="replacesId"
			options={(active.data?.items ?? []).map((device) => ({
				label: device.label,
				value: device.id,
			}))}
			placeholder={t.noReplace}
		/>
	);
}

function Phones() {
	const t = useText(devicesText);
	const c = useText(commonText);
	const e = useText(enumText);
	const f = useFormat();
	const [status, setStatus] = useState<PhoneStatus | "">("pending");
	const phones = useQuery({
		queryFn: () =>
			unwrap(
				api.admin.devices["subscriber-devices"].$get({
					query: { status: status || undefined },
				})
			),
		queryKey: [...devicesKey, "phones", status],
	});
	const approve = useApiMutation({
		invalidate: [devicesKey],
		mutationFn: (input: { id: string; replacesId?: string }) =>
			unwrap(
				api.admin.devices["subscriber-devices"][":id"].approve.$post(
					{ param: { id: input.id } },
					json(input.replacesId ? { replacesId: input.replacesId } : {})
				)
			),
		successMessage: t.approved,
	});
	const revoke = useApiMutation({
		invalidate: [devicesKey],
		mutationFn: (input: { id: string; reason: string }) =>
			unwrap(
				api.admin.devices["subscriber-devices"][":id"].revoke.$post(
					{ param: { id: input.id } },
					json({ reason: input.reason })
				)
			),
		successMessage: t.revoked,
	});
	return (
		<Section description={t.phonesHint} title={t.phones}>
			<label
				className="mb-3 flex items-center gap-2 text-sm"
				htmlFor="phone-status"
			>
				{t.status}
				<NativeSelect
					className="w-44"
					id="phone-status"
					onChange={(event) =>
						setStatus(event.target.value as PhoneStatus | "")
					}
					value={status}
				>
					<option value="">{c.all}</option>
					<option value="pending">{e.device_pending}</option>
					<option value="active">{e.device_active}</option>
					<option value="revoked">{e.device_revoked}</option>
				</NativeSelect>
			</label>
			<QueryView
				empty={t.emptyPhones}
				isEmpty={(data) => data.items.length === 0}
				query={phones}
			>
				{(data) => (
					<TableWrap>
						<Table>
							<TableHeader>
								<TableRow>
									<TableHead>{t.member}</TableHead>
									<TableHead>{t.label}</TableHead>
									<TableHead>{t.status}</TableHead>
									<TableHead>{t.registered}</TableHead>
									<TableHead>{t.lastUsed}</TableHead>
									<TableHead>{c.actions}</TableHead>
								</TableRow>
							</TableHeader>
							<TableBody>
								{data.items.map((device) => (
									<TableRow key={device.id}>
										<TableCell className="font-medium">
											{device.userName ?? device.userId}
										</TableCell>
										<TableCell>{device.label}</TableCell>
										<TableCell>
											<StatusBadge tone={PHONE_TONE[device.status]}>
												{enumLabel(e, "device", device.status)}
											</StatusBadge>
										</TableCell>
										<TableCell>{f.dateTime(device.createdAt)}</TableCell>
										<TableCell>
											{device.lastUsedAt
												? f.dateTime(device.lastUsedAt)
												: t.never}
										</TableCell>
										<TableCell>
											<div className="flex flex-wrap gap-1">
												{device.status === "pending" ? (
													<FormDialog
														onSubmit={(values) =>
															approve.mutateAsync({
																id: device.id,
																replacesId: values.replacesId,
															})
														}
														submitLabel={t.approve}
														title={t.approveTitle}
														trigger={t.approve}
														triggerSize="sm"
													>
														<p className="text-sm">
															{device.userName} — {device.label}
														</p>
														<ReplaceSelect userId={device.userId} />
													</FormDialog>
												) : null}
												{device.status === "revoked" ? null : (
													<FormDialog
														onSubmit={(values) =>
															revoke.mutateAsync({
																id: device.id,
																reason: values.reason ?? "",
															})
														}
														submitLabel={t.revoke}
														title={t.revokeTitle}
														trigger={t.revoke}
														triggerSize="sm"
														triggerVariant="destructive"
													>
														<TextInput
															label={t.revokeReason}
															maxLength={500}
															minLength={3}
															name="reason"
															required
														/>
													</FormDialog>
												)}
											</div>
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

function deviceState(
	t: typeof devicesText.en,
	device: { isActive: boolean; revokedAt: string | null }
) {
	if (device.revokedAt) {
		return t.revokedState;
	}
	return device.isActive ? t.active : t.inactive;
}

function KeyDialog({
	onClose,
	reveal,
}: {
	onClose: () => void;
	reveal: { key: string; name: string } | null;
}) {
	const t = useText(devicesText);
	const copy = async () => {
		if (reveal) {
			await navigator.clipboard.writeText(reveal.key);
			toast.success(t.copied);
		}
	};
	return (
		<Dialog
			onOpenChange={(open) => (open ? null : onClose())}
			open={reveal !== null}
		>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>{reveal ? t.keyTitle(reveal.name) : ""}</DialogTitle>
					<DialogDescription>{t.keyBody}</DialogDescription>
				</DialogHeader>
				<code
					className="block break-all border bg-muted p-2 text-xs"
					data-testid="device-key"
					dir="ltr"
				>
					{reveal?.key}
				</code>
				<Button onClick={copy}>{t.copy}</Button>
			</DialogContent>
		</Dialog>
	);
}

function useLocations() {
	return useQuery({
		queryFn: () => unwrap(api.admin.devices.locations.$get()),
		queryKey: [...devicesKey, "locations"],
	});
}

function AccessDevices() {
	const t = useText(devicesText);
	const c = useText(commonText);
	const f = useFormat();
	const localName = useLocalName();
	const [reveal, setReveal] = useState<{ key: string; name: string } | null>(
		null
	);
	const devices = useQuery({
		queryFn: () => unwrap(api.admin.devices["access-devices"].$get()),
		queryKey: [...devicesKey, "access"],
	});
	const locations = useLocations();
	const points = locations.data?.accessPoints ?? [];
	const pointOptions = points.map((point) => ({
		label: `${localName(point)} (${point.code})`,
		value: point.id,
	}));
	const pointName = (id: string | null) => {
		const point = points.find((item) => item.id === id);
		return point ? localName(point) : t.noPoint;
	};
	const create = useApiMutation({
		invalidate: [devicesKey],
		mutationFn: (values: Values) =>
			unwrap(
				api.admin.devices["access-devices"].$post(
					{},
					json({
						accessPointId: values.accessPointId ?? null,
						kind: values.kind,
						name: values.name,
					})
				)
			),
		onSuccess: (result) =>
			setReveal({ key: result.apiKey, name: result.device.name }),
		successMessage: false,
	});
	const update = useApiMutation({
		invalidate: [devicesKey],
		mutationFn: (input: { id: string; values: Values }) =>
			unwrap(
				api.admin.devices["access-devices"][":id"].$patch(
					{ param: { id: input.id } },
					json({
						accessPointId: input.values.accessPointId ?? null,
						isActive: input.values.isActive === "on",
						name: input.values.name,
					})
				)
			),
		successMessage: t.saved,
	});
	const change = useApiMutation({
		invalidate: [devicesKey],
		mutationFn: (input: { action: "rotate-key" | "revoke"; id: string }) =>
			unwrap(
				api.admin.devices["access-devices"][":id"][
					":action{rotate-key|revoke}"
				].$post({
					param: { action: input.action, id: input.id },
				})
			),
		onSuccess: (result) => {
			if ("apiKey" in result && typeof result.apiKey === "string") {
				setReveal({ key: result.apiKey, name: result.device.name });
			} else {
				toast.success(t.revoked);
			}
		},
		successMessage: false,
	});
	const kindOptions = DEVICE_KINDS.map((kind) => ({
		label: label(t, `kind_${kind}`),
		value: kind,
	}));
	return (
		<Section
			actions={
				<FormDialog
					onSubmit={create.mutateAsync}
					title={t.newDevice}
					trigger={t.newDevice}
					triggerSize="sm"
				>
					<TextInput label={t.name} maxLength={120} name="name" required />
					<SelectInput label={t.kind} name="kind" options={kindOptions} />
					<SelectInput
						label={t.accessPoint}
						name="accessPointId"
						options={pointOptions}
						placeholder={t.noPoint}
					/>
				</FormDialog>
			}
			description={
				<>
					{t.accessHint} {t.simulatorHint}{" "}
					<code dir="ltr">
						SIM_DEVICE_KEY=… npm run simulate:access -w server -- scan
						&lt;token&gt;
					</code>
				</>
			}
			title={t.accessDevices}
		>
			<KeyDialog onClose={() => setReveal(null)} reveal={reveal} />
			<QueryView
				empty={t.emptyDevices}
				isEmpty={(data) => data.items.length === 0}
				query={devices}
			>
				{(data) => (
					<TableWrap>
						<Table>
							<TableHeader>
								<TableRow>
									<TableHead>{t.name}</TableHead>
									<TableHead>{t.kind}</TableHead>
									<TableHead>{t.accessPoint}</TableHead>
									<TableHead>{t.status}</TableHead>
									<TableHead>{t.lastSeen}</TableHead>
									<TableHead>{c.actions}</TableHead>
								</TableRow>
							</TableHeader>
							<TableBody>
								{data.items.map((device) => (
									<TableRow data-device={device.name} key={device.id}>
										<TableCell className="font-medium">{device.name}</TableCell>
										<TableCell>{label(t, `kind_${device.kind}`)}</TableCell>
										<TableCell>{pointName(device.accessPointId)}</TableCell>
										<TableCell>
											<StatusBadge
												tone={
													device.revokedAt || !device.isActive
														? "neutral"
														: "success"
												}
											>
												{deviceState(t, device)}
											</StatusBadge>
										</TableCell>
										<TableCell>
											{device.lastSeenAt
												? f.dateTime(device.lastSeenAt)
												: t.never}
										</TableCell>
										<TableCell>
											{device.revokedAt ? null : (
												<div className="flex flex-wrap gap-1">
													<FormDialog
														onSubmit={(values) =>
															update.mutateAsync({ id: device.id, values })
														}
														title={device.name}
														trigger={t.edit}
														triggerSize="sm"
														triggerVariant="outline"
													>
														<TextInput
															defaultValue={device.name}
															label={t.name}
															maxLength={120}
															name="name"
															required
														/>
														<SelectInput
															defaultValue={device.accessPointId ?? ""}
															label={t.accessPoint}
															name="accessPointId"
															options={pointOptions}
															placeholder={t.noPoint}
														/>
														<CheckField
															defaultChecked={device.isActive}
															label={t.active}
															name="isActive"
														/>
													</FormDialog>
													<ConfirmButton
														body={t.rotateBody}
														label={t.rotate}
														onConfirm={() =>
															change.mutate({
																action: "rotate-key",
																id: device.id,
															})
														}
														title={t.rotateTitle}
													/>
													<ConfirmButton
														body={t.revokeDeviceBody}
														label={t.revoke}
														onConfirm={() =>
															change.mutate({ action: "revoke", id: device.id })
														}
														title={t.revokeDeviceTitle}
														variant="destructive"
													/>
												</div>
											)}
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

function Locations() {
	const t = useText(devicesText);
	const c = useText(commonText);
	const localName = useLocalName();
	const locations = useLocations();
	const locationList = locations.data?.locations ?? [];
	const locationOptions = locationList.map((location) => ({
		label: localName(location),
		value: location.id,
	}));
	const locationName = (id: string | null) =>
		localName(locationList.find((item) => item.id === id)) || "—";
	const save = useApiMutation({
		invalidate: [devicesKey, ["admin", "spaces"]],
		mutationFn: (input: {
			entity: "location" | "point";
			id?: string;
			values: Values;
		}) => {
			const v = input.values;
			const common = {
				code: v.code,
				isActive: v.isActive === "on",
				nameAr: v.nameAr,
				nameEn: v.nameEn,
			};
			if (input.entity === "location") {
				const body = json({
					...common,
					kind: v.kind,
					parentId: v.parentId ?? null,
					sortOrder: intOrNull(v.sortOrder) ?? 0,
				});
				return unwrap(
					input.id
						? api.admin.devices.locations[":id"].$patch(
								{ param: { id: input.id } },
								body
							)
						: api.admin.devices.locations.$post({}, body)
				);
			}
			const body = json({
				...common,
				kind: v.kind,
				locationId: v.locationId,
				mode: v.mode,
			});
			return unwrap(
				input.id
					? api.admin.devices["access-points"][":id"].$patch(
							{ param: { id: input.id } },
							body
						)
					: api.admin.devices["access-points"].$post({}, body)
			);
		},
		successMessage: t.saved,
	});
	type Location = (typeof locationList)[number];
	type Point = NonNullable<typeof locations.data>["accessPoints"][number];
	const locationFields = (location?: Location) => (
		<>
			<div className="grid gap-3 sm:grid-cols-2">
				<TextInput
					defaultValue={location?.nameAr}
					label={t.nameAr}
					name="nameAr"
					required
				/>
				<TextInput
					defaultValue={location?.nameEn}
					label={t.nameEn}
					name="nameEn"
					required
				/>
				<TextInput
					defaultValue={location?.code}
					dir="ltr"
					label={t.code}
					maxLength={40}
					name="code"
					required
				/>
				<SelectInput
					defaultValue={location?.kind ?? "zone"}
					label={t.locationKind}
					name="kind"
					options={(["site", "floor", "zone"] as const).map((kind) => ({
						label: label(t, `kind_${kind}`),
						value: kind,
					}))}
				/>
				<SelectInput
					defaultValue={location?.parentId ?? ""}
					label={t.parent}
					name="parentId"
					options={locationOptions.filter(
						(option) => option.value !== location?.id
					)}
					placeholder={t.noParent}
				/>
				<TextInput
					defaultValue={location?.sortOrder ?? 0}
					label={t.sortOrder}
					min={0}
					name="sortOrder"
					type="number"
				/>
			</div>
			<CheckField
				defaultChecked={location?.isActive ?? true}
				label={t.active}
				name="isActive"
			/>
		</>
	);
	const pointFields = (point?: Point) => (
		<>
			<div className="grid gap-3 sm:grid-cols-2">
				<TextInput
					defaultValue={point?.nameAr}
					label={t.nameAr}
					name="nameAr"
					required
				/>
				<TextInput
					defaultValue={point?.nameEn}
					label={t.nameEn}
					name="nameEn"
					required
				/>
				<TextInput
					defaultValue={point?.code}
					dir="ltr"
					label={t.code}
					maxLength={40}
					name="code"
					required
				/>
				<SelectInput
					defaultValue={point?.kind ?? "reception_scanner"}
					label={t.kind}
					name="kind"
					options={DEVICE_KINDS.map((kind) => ({
						label: label(t, `kind_${kind}`),
						value: kind,
					}))}
				/>
				<SelectInput
					defaultValue={point?.locationId}
					label={t.location}
					name="locationId"
					options={locationOptions}
					required
				/>
				<SelectInput
					defaultValue={point?.mode ?? "bidirectional"}
					label={t.mode}
					name="mode"
					options={(["entry", "exit", "bidirectional"] as const).map(
						(mode) => ({ label: label(t, `mode_${mode}`), value: mode })
					)}
				/>
			</div>
			<CheckField
				defaultChecked={point?.isActive ?? true}
				label={t.active}
				name="isActive"
			/>
		</>
	);
	return (
		<Section
			actions={
				<>
					<FormDialog
						onSubmit={(values) =>
							save.mutateAsync({ entity: "location", values })
						}
						title={t.newLocation}
						trigger={t.newLocation}
						triggerSize="sm"
						triggerVariant="outline"
					>
						{locationFields()}
					</FormDialog>
					<FormDialog
						onSubmit={(values) => save.mutateAsync({ entity: "point", values })}
						title={t.newPoint}
						trigger={t.newPoint}
						triggerSize="sm"
					>
						{pointFields()}
					</FormDialog>
				</>
			}
			title={t.locations}
		>
			<QueryView query={locations}>
				{(data) => (
					<div className="grid gap-4 lg:grid-cols-2">
						<TableWrap>
							<Table>
								<TableHeader>
									<TableRow>
										<TableHead>{t.location}</TableHead>
										<TableHead>{t.locationKind}</TableHead>
										<TableHead>{t.parent}</TableHead>
										<TableHead>{c.actions}</TableHead>
									</TableRow>
								</TableHeader>
								<TableBody>
									{data.locations.length === 0 ? (
										<TableRow>
											<TableCell colSpan={4}>{t.emptyLocations}</TableCell>
										</TableRow>
									) : null}
									{data.locations.map((location) => (
										<TableRow key={location.id}>
											<TableCell>
												<div className="font-medium">{localName(location)}</div>
												<div className="text-muted-foreground" dir="ltr">
													{location.code}
												</div>
											</TableCell>
											<TableCell>{label(t, `kind_${location.kind}`)}</TableCell>
											<TableCell>{locationName(location.parentId)}</TableCell>
											<TableCell>
												<FormDialog
													onSubmit={(values) =>
														save.mutateAsync({
															entity: "location",
															id: location.id,
															values,
														})
													}
													title={localName(location)}
													trigger={t.edit}
													triggerSize="sm"
													triggerVariant="outline"
												>
													{locationFields(location)}
												</FormDialog>
											</TableCell>
										</TableRow>
									))}
								</TableBody>
							</Table>
						</TableWrap>
						<TableWrap>
							<Table>
								<TableHeader>
									<TableRow>
										<TableHead>{t.points}</TableHead>
										<TableHead>{t.mode}</TableHead>
										<TableHead>{t.location}</TableHead>
										<TableHead>{c.actions}</TableHead>
									</TableRow>
								</TableHeader>
								<TableBody>
									{data.accessPoints.length === 0 ? (
										<TableRow>
											<TableCell colSpan={4}>{t.emptyPoints}</TableCell>
										</TableRow>
									) : null}
									{data.accessPoints.map((point) => (
										<TableRow key={point.id}>
											<TableCell>
												<div className="font-medium">{localName(point)}</div>
												<div className="text-muted-foreground text-xs">
													{label(t, `kind_${point.kind}`)} ·{" "}
													<span dir="ltr">{point.code}</span>
												</div>
											</TableCell>
											<TableCell>{label(t, `mode_${point.mode}`)}</TableCell>
											<TableCell>{locationName(point.locationId)}</TableCell>
											<TableCell>
												<FormDialog
													onSubmit={(values) =>
														save.mutateAsync({
															entity: "point",
															id: point.id,
															values,
														})
													}
													title={localName(point)}
													trigger={t.edit}
													triggerSize="sm"
													triggerVariant="outline"
												>
													{pointFields(point)}
												</FormDialog>
											</TableCell>
										</TableRow>
									))}
								</TableBody>
							</Table>
						</TableWrap>
					</div>
				)}
			</QueryView>
		</Section>
	);
}

export default function AdminDevicesPage() {
	const t = useText(devicesText);
	return (
		<div>
			<PageHeader description={t.description} title={t.title} />
			<Phones />
			<AccessDevices />
			<Locations />
		</div>
	);
}
