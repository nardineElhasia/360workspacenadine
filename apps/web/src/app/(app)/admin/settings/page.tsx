"use client";

import { Button } from "@360workspacenadine/ui/components/button";
import { useQuery } from "@tanstack/react-query";
import type { FormEvent, ReactNode } from "react";
import { toast } from "sonner";

import { CheckField, intOrNull } from "@/components/admin/shared";
import {
	formValues,
	PageHeader,
	QueryView,
	Section,
	SelectInput,
	TextAreaInput,
	TextInput,
} from "@/components/app/ui";
import { api, json, unwrap } from "@/lib/api";
import { dinarsToDirhams, dirhamsToDinars } from "@/lib/format";
import { useLocalName, useText } from "@/lib/i18n";
import { useApiMutation } from "@/lib/query";
import { useAppSession } from "@/lib/session";

import { DebtExemptions, GuestPrivacy } from "./policies";
import { settingsText } from "./text";

type Values = Partial<Record<string, string>>;
type Settings = Record<string, unknown>;
type Patch = Record<string, unknown>;
type Text = (typeof settingsText)["en"];
interface Hours {
	end: string;
	start: string;
}
interface UnpaidPolicy {
	graceDays: number;
	mode: string;
	thresholdDirham: number;
}
interface GuestPolicy {
	allowedSpaceTypeIds: string[] | null;
	allowReentry: boolean;
}

export const settingsKey = ["admin", "settings"] as const;
const UNPAID_MODES = [
	"allow",
	"warn",
	"block_bookings",
	"block_entry",
	"block_both",
] as const;
const ANONYMIZATION = ["off", "dry_run", "apply"] as const;
const DATE_LINE = /^\d{4}-\d{2}-\d{2}$/;
const WHITESPACE = /\s+/;

const asText = (value: unknown) =>
	typeof value === "number" || typeof value === "string" ? String(value) : "";

/** Integer keys: filled fields only (an empty field keeps the current value). */
function intKeys(values: Values, keys: readonly string[]): Patch {
	const patch: Patch = {};
	for (const key of keys) {
		const value = intOrNull(values[key]);
		if (value !== null) {
			patch[key] = value;
		}
	}
	return patch;
}

/** Both times or neither; one alone is an error message. */
function hoursPair(start?: string, end?: string): Hours | null | string {
	if (!(start || end)) {
		return null;
	}
	if (!(start && end)) {
		return "incomplete";
	}
	return { end, start };
}

function useSaveSettings() {
	const t = useText(settingsText);
	return useApiMutation({
		invalidate: [settingsKey],
		mutationFn: (patch: Patch) =>
			unwrap(api.admin.settings.$patch({}, json(patch))),
		successMessage: t.saved,
	});
}

/** One settings group: its own form and save button; `build` returns the patch or an error. */
function SettingsForm({
	build,
	children,
	description,
	title,
}: {
	build: (values: Values, form: HTMLFormElement) => Patch | string;
	children: ReactNode;
	description?: ReactNode;
	title: ReactNode;
}) {
	const t = useText(settingsText);
	const save = useSaveSettings();
	const onSubmit = (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		const patch = build(formValues(event.currentTarget), event.currentTarget);
		if (typeof patch === "string") {
			toast.error(patch);
			return;
		}
		if (Object.keys(patch).length === 0) {
			toast.info(t.nothingToSave);
			return;
		}
		save.mutate(patch);
	};
	return (
		<Section description={description} title={title}>
			<form className="grid gap-3" onSubmit={onSubmit}>
				{children}
				<div>
					<Button
						aria-busy={save.isPending}
						disabled={save.isPending}
						type="submit"
					>
						{t.save}
					</Button>
				</div>
			</form>
		</Section>
	);
}

function NumberField({
	label,
	max,
	min,
	name,
	settings,
}: {
	label: string;
	max: number;
	min: number;
	name: string;
	settings: Settings;
}) {
	const t = useText(settingsText);
	return (
		<TextInput
			defaultValue={asText(settings[name])}
			label={label}
			max={max}
			min={min}
			name={name}
			placeholder={t.defaultPlaceholder}
			type="number"
		/>
	);
}

function HoursFields({
	hours,
	label,
	prefix,
}: {
	hours: Hours | undefined;
	label: string;
	prefix: string;
}) {
	const t = useText(settingsText);
	return (
		<fieldset className="grid grid-cols-2 gap-3">
			<legend className="mb-1 font-medium text-sm">{label}</legend>
			<TextInput
				defaultValue={hours?.start}
				label={t.open}
				name={`${prefix}.start`}
				type="time"
			/>
			<TextInput
				defaultValue={hours?.end}
				label={t.close}
				name={`${prefix}.end`}
				type="time"
			/>
		</fieldset>
	);
}

function buildHours(
	t: Text,
	values: Values,
	locationIds: string[]
): Patch | string {
	const patch: Patch = {};
	const main = hoursPair(values["main.start"], values["main.end"]);
	if (typeof main === "string") {
		return t.hoursIncomplete;
	}
	if (main) {
		patch.openingHours = main;
	}
	const byLocation: Record<string, Hours> = {};
	for (const id of locationIds) {
		const pair = hoursPair(values[`${id}.start`], values[`${id}.end`]);
		if (typeof pair === "string") {
			return t.hoursIncomplete;
		}
		if (pair) {
			byLocation[id] = pair;
		}
	}
	patch["openingHours.byLocation"] = byLocation;
	const dates = (values.closedDates ?? "")
		.split(WHITESPACE)
		.filter((line) => line !== "");
	if (dates.some((line) => !DATE_LINE.test(line))) {
		return t.badDates;
	}
	patch.closedDates = [...new Set(dates)].sort();
	return patch;
}

function HoursForm({ settings }: { settings: Settings }) {
	const t = useText(settingsText);
	const localName = useLocalName();
	const locations = useQuery({
		queryFn: () => unwrap(api.admin.devices.locations.$get()),
		queryKey: ["admin", "devices", "locations"],
	});
	const list = locations.data?.locations ?? [];
	const byLocation = (settings["openingHours.byLocation"] ?? {}) as Record<
		string,
		Hours
	>;
	const closed = (settings.closedDates ?? []) as string[];
	return (
		<SettingsForm
			build={(values) =>
				buildHours(
					t,
					values,
					list.map((location) => location.id)
				)
			}
			title={t.hours}
		>
			<HoursFields
				hours={settings.openingHours as Hours | undefined}
				label={t.mainHours}
				prefix="main"
			/>
			{list.length > 0 ? (
				<p className="font-medium text-sm">{t.byLocation}</p>
			) : null}
			{list.map((location) => (
				<HoursFields
					hours={byLocation[location.id]}
					key={location.id}
					label={localName(location)}
					prefix={location.id}
				/>
			))}
			<TextAreaInput
				defaultValue={closed.join("\n")}
				label={t.closedDates}
				name="closedDates"
				rows={3}
			/>
		</SettingsForm>
	);
}

function UnpaidForm({ settings }: { settings: Settings }) {
	const t = useText(settingsText);
	const policy = settings["charges.unpaidPolicy"] as UnpaidPolicy | undefined;
	return (
		<SettingsForm
			build={(values) => ({
				"charges.unpaidPolicy": {
					graceDays: intOrNull(values.graceDays) ?? 0,
					mode: values.mode,
					thresholdDirham: dinarsToDirhams(values.threshold ?? "0"),
				},
			})}
			description={t.exitNever}
			title={t.unpaid}
		>
			<div className="grid gap-3 sm:grid-cols-3">
				<TextInput
					defaultValue={asText(policy?.graceDays)}
					label={t.graceDays}
					max={365}
					min={0}
					name="graceDays"
					required
					type="number"
				/>
				<TextInput
					defaultValue={
						policy ? String(dirhamsToDinars(policy.thresholdDirham)) : ""
					}
					label={t.threshold}
					min={0}
					name="threshold"
					required
					step="0.001"
					type="number"
				/>
				<SelectInput
					defaultValue={policy?.mode ?? ""}
					label={t.mode}
					name="mode"
					options={UNPAID_MODES.map((mode) => ({
						label: t[`mode_${mode}`],
						value: mode,
					}))}
					placeholder={t.defaultPlaceholder}
					required
				/>
			</div>
		</SettingsForm>
	);
}

function GuestPolicyForm({ settings }: { settings: Settings }) {
	const t = useText(settingsText);
	const localName = useLocalName();
	const policy = settings["guests.policy"] as GuestPolicy | undefined;
	const types = useQuery({
		queryFn: () =>
			unwrap(api.spaces.types.$get({ query: { includeInactive: "true" } })),
		queryKey: ["admin", "spaces", "types"],
	});
	const allowed = new Set(policy?.allowedSpaceTypeIds ?? []);
	return (
		<SettingsForm
			build={(_values, form) => {
				const ids = new FormData(form)
					.getAll("spaceTypeId")
					.filter((id): id is string => typeof id === "string");
				return {
					"guests.policy": {
						allowedSpaceTypeIds: ids.length > 0 ? ids : null,
						allowReentry: new FormData(form).get("allowReentry") === "on",
					},
				};
			}}
			title={t.guests}
		>
			<CheckField
				defaultChecked={policy?.allowReentry}
				label={t.allowReentry}
				name="allowReentry"
			/>
			<fieldset className="grid gap-2 sm:grid-cols-2">
				<legend className="mb-1 text-sm">{t.allowedTypes}</legend>
				{(types.data?.items ?? []).map((type) => (
					<label className="flex items-center gap-2 text-sm" key={type.id}>
						<input
							className="size-4"
							defaultChecked={allowed.has(type.id)}
							name="spaceTypeId"
							type="checkbox"
							value={type.id}
						/>
						{localName(type)}
					</label>
				))}
			</fieldset>
		</SettingsForm>
	);
}

function booleanOption(value: unknown) {
	if (value === true) {
		return "true";
	}
	if (value === false) {
		return "false";
	}
	return "";
}

function SettingsForms({ settings }: { settings: Settings }) {
	const t = useText(settingsText);
	const anonymization = asText(settings["retention.guestAnonymization"]);
	return (
		<div className="grid gap-x-4 lg:grid-cols-2">
			<HoursForm settings={settings} />
			<div>
				<SettingsForm
					build={(values) =>
						intKeys(values, [
							"booking.checkInEarlyMinutes",
							"booking.expiryAlertMinutes",
							"booking.noShowGraceMinutes",
						])
					}
					title={t.booking}
				>
					<NumberField
						label={t.checkInEarly}
						max={240}
						min={0}
						name="booking.checkInEarlyMinutes"
						settings={settings}
					/>
					<NumberField
						label={t.expiryAlert}
						max={240}
						min={1}
						name="booking.expiryAlertMinutes"
						settings={settings}
					/>
					<NumberField
						label={t.noShowGrace}
						max={240}
						min={0}
						name="booking.noShowGraceMinutes"
						settings={settings}
					/>
				</SettingsForm>
				<SettingsForm
					build={(values) =>
						intKeys(values, ["qr.ttlSeconds", "access.maxSubscriberDevices"])
					}
					title={t.access}
				>
					<NumberField
						label={t.qrTtl}
						max={120}
						min={10}
						name="qr.ttlSeconds"
						settings={settings}
					/>
					<NumberField
						label={t.maxDevices}
						max={10}
						min={1}
						name="access.maxSubscriberDevices"
						settings={settings}
					/>
				</SettingsForm>
			</div>
			<UnpaidForm settings={settings} />
			<GuestPolicyForm settings={settings} />
			<SettingsForm
				build={(values) => {
					const patch = intKeys(values, [
						"offline.maxAgeHours",
						"offline.maxClockSkewMinutes",
					]);
					if (values.overtime) {
						patch["overtime.enabled"] = values.overtime === "true";
					}
					return patch;
				}}
				title={`${t.offline} · ${t.overtime}`}
			>
				<NumberField
					label={t.maxAge}
					max={168}
					min={1}
					name="offline.maxAgeHours"
					settings={settings}
				/>
				<NumberField
					label={t.skew}
					max={60}
					min={0}
					name="offline.maxClockSkewMinutes"
					settings={settings}
				/>
				<SelectInput
					defaultValue={booleanOption(settings["overtime.enabled"])}
					label={t.overtimeEnabled}
					name="overtime"
					options={[
						{ label: t.enabled, value: "true" },
						{ label: t.disabled, value: "false" },
					]}
					placeholder={t.defaultPlaceholder}
				/>
			</SettingsForm>
			<SettingsForm
				build={(values) => {
					const patch = intKeys(values, ["retention.guestInactiveMonths"]);
					if (values.anonymization) {
						patch["retention.guestAnonymization"] = values.anonymization;
					}
					return patch;
				}}
				description={t.retentionHint}
				title={t.retention}
			>
				<NumberField
					label={t.inactiveMonths}
					max={120}
					min={1}
					name="retention.guestInactiveMonths"
					settings={settings}
				/>
				<SelectInput
					defaultValue={anonymization}
					label={t.anonymization}
					name="anonymization"
					options={ANONYMIZATION.map((mode) => ({
						label: t[`anon_${mode}`],
						value: mode,
					}))}
					placeholder={t.defaultPlaceholder}
				/>
			</SettingsForm>
		</div>
	);
}

export default function AdminSettingsPage() {
	const t = useText(settingsText);
	const session = useAppSession();
	const settings = useQuery({
		queryFn: () => unwrap(api.admin.settings.$get()),
		queryKey: settingsKey,
	});
	return (
		<div>
			<PageHeader description={t.description} title={t.title} />
			<QueryView query={settings} rows={6}>
				{(data) => <SettingsForms settings={data.values as Settings} />}
			</QueryView>
			{session.can({ subscription: ["manage"] }) ? <DebtExemptions /> : null}
			<GuestPrivacy />
		</div>
	);
}
