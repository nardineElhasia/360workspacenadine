"use client";

import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "@360workspacenadine/ui/components/table";
import { useQuery } from "@tanstack/react-query";

import { CheckField, intOrNull } from "@/components/admin/shared";
import {
	FormDialog,
	PageHeader,
	QueryView,
	Section,
	SelectInput,
	StatusBadge,
	TableWrap,
	TextAreaInput,
	TextInput,
} from "@/components/app/ui";
import { api, json, unwrap } from "@/lib/api";
import { useLocalName, useText } from "@/lib/i18n";
import { commonText, enumLabel, enumText } from "@/lib/messages/common";
import { useApiMutation } from "@/lib/query";

import { spacesText } from "./text";

type Values = Partial<Record<string, string>>;
const spacesKey = ["admin", "spaces"] as const;

const fetchTypes = () =>
	unwrap(api.spaces.types.$get({ query: { includeInactive: "true" } }));
type SpaceType = Awaited<ReturnType<typeof fetchTypes>>["items"][number];
const fetchSpaces = () =>
	unwrap(api.spaces.$get({ query: { includeInactive: "true" } }));
type Space = Awaited<ReturnType<typeof fetchSpaces>>["items"][number];

const typeBody = (values: Values) => ({
	cancellationDeadlineMinutes:
		intOrNull(values.cancellationDeadlineMinutes) ?? 0,
	code: values.code,
	consumesCredit: values.consumesCredit === "on" ? "meeting_minutes" : null,
	isActive: values.isActive === "on",
	lateCancellationRestoresCredit:
		values.lateCancellationRestoresCredit === "on",
	maxAdvanceDays: intOrNull(values.maxAdvanceDays) ?? 0,
	maxMinutes: intOrNull(values.maxMinutes),
	minMinutes: intOrNull(values.minMinutes),
	nameAr: values.nameAr,
	nameEn: values.nameEn,
	slotMinutes: intOrNull(values.slotMinutes),
	sortOrder: intOrNull(values.sortOrder) ?? 0,
});

const spaceBody = (values: Values) => ({
	capacity: intOrNull(values.capacity),
	code: values.code,
	isActive: values.isActive === "on",
	locationId: values.locationId ?? null,
	nameAr: values.nameAr,
	nameEn: values.nameEn,
	notes: values.notes ?? null,
});

function TypeFields({ type }: { type?: SpaceType }) {
	const t = useText(spacesText);
	const e = useText(enumText);
	return (
		<>
			<div className="grid gap-3 sm:grid-cols-2">
				<TextInput
					defaultValue={type?.nameAr}
					label={t.nameAr}
					name="nameAr"
					required
				/>
				<TextInput
					defaultValue={type?.nameEn}
					label={t.nameEn}
					name="nameEn"
					required
				/>
				<TextInput
					defaultValue={type?.code}
					dir="ltr"
					label={t.code}
					name="code"
					required
				/>
				{type ? (
					<p className="self-end text-muted-foreground text-xs">
						{t.bookingMode}: {enumLabel(e, "mode", type.bookingMode)} —{" "}
						{t.modeFixed}
					</p>
				) : (
					<SelectInput
						defaultValue="slot"
						label={t.bookingMode}
						name="bookingMode"
						options={[
							{ label: enumLabel(e, "mode", "slot"), value: "slot" },
							{ label: enumLabel(e, "mode", "daily"), value: "daily" },
						]}
					/>
				)}
				<TextInput
					defaultValue={type?.slotMinutes ?? ""}
					label={t.slotMinutes}
					max={1440}
					min={1}
					name="slotMinutes"
					type="number"
				/>
				<TextInput
					defaultValue={type?.minMinutes ?? ""}
					label={t.minMinutes}
					max={1440}
					min={1}
					name="minMinutes"
					type="number"
				/>
				<TextInput
					defaultValue={type?.maxMinutes ?? ""}
					label={t.maxMinutes}
					max={1440}
					min={1}
					name="maxMinutes"
					type="number"
				/>
				<TextInput
					defaultValue={type?.maxAdvanceDays ?? 14}
					label={t.maxAdvanceDays}
					max={366}
					min={0}
					name="maxAdvanceDays"
					type="number"
				/>
				<TextInput
					defaultValue={type?.cancellationDeadlineMinutes ?? 60}
					label={t.cancellationDeadline}
					max={10_080}
					min={0}
					name="cancellationDeadlineMinutes"
					type="number"
				/>
				<TextInput
					defaultValue={type?.sortOrder ?? 0}
					label={t.sortOrder}
					min={0}
					name="sortOrder"
					type="number"
				/>
			</div>
			<CheckField
				defaultChecked={type ? type.consumesCredit !== null : false}
				label={t.consumesCredit}
				name="consumesCredit"
			/>
			<CheckField
				defaultChecked={type?.lateCancellationRestoresCredit ?? false}
				label={t.lateRestores}
				name="lateCancellationRestoresCredit"
			/>
			<CheckField
				defaultChecked={type?.isActive ?? true}
				label={t.active}
				name="isActive"
			/>
		</>
	);
}

function SpaceFields({
	locations,
	space,
	types,
}: {
	locations: { id: string; label: string }[];
	space?: Space;
	types: SpaceType[];
}) {
	const t = useText(spacesText);
	const localName = useLocalName();
	return (
		<>
			<div className="grid gap-3 sm:grid-cols-2">
				<TextInput
					defaultValue={space?.nameAr}
					label={t.nameAr}
					name="nameAr"
					required
				/>
				<TextInput
					defaultValue={space?.nameEn}
					label={t.nameEn}
					name="nameEn"
					required
				/>
				<TextInput
					defaultValue={space?.code}
					dir="ltr"
					label={t.code}
					name="code"
					required
				/>
				<TextInput
					defaultValue={space?.capacity ?? 1}
					label={t.capacity}
					max={10_000}
					min={1}
					name="capacity"
					required
					type="number"
				/>
				{space ? null : (
					<SelectInput
						label={t.type}
						name="spaceTypeId"
						options={types.map((type) => ({
							label: localName(type),
							value: type.id,
						}))}
						required
					/>
				)}
				<SelectInput
					defaultValue={space?.locationId ?? ""}
					label={t.location}
					name="locationId"
					options={locations.map((location) => ({
						label: location.label,
						value: location.id,
					}))}
					placeholder={t.noLocation}
				/>
			</div>
			<TextAreaInput
				defaultValue={space?.notes ?? ""}
				label={t.notes}
				maxLength={1000}
				name="notes"
			/>
			<CheckField
				defaultChecked={space?.isActive ?? true}
				label={t.active}
				name="isActive"
			/>
		</>
	);
}

export default function AdminSpacesPage() {
	const t = useText(spacesText);
	const c = useText(commonText);
	const e = useText(enumText);
	const localName = useLocalName();
	const types = useQuery({
		queryFn: fetchTypes,
		queryKey: [...spacesKey, "types"],
	});
	const spaces = useQuery({
		queryFn: fetchSpaces,
		queryKey: [...spacesKey, "list"],
	});
	const locations = useQuery({
		queryFn: () => unwrap(api.admin.devices.locations.$get()),
		queryKey: ["admin", "devices", "locations"],
	});
	const locationOptions = (locations.data?.locations ?? []).map((location) => ({
		id: location.id,
		label: localName(location),
	}));
	const invalidate = [spacesKey, ["spaces"]] as const;
	const createType = useApiMutation({
		invalidate,
		mutationFn: (values: Values) =>
			unwrap(
				api.admin.spaces.types.$post(
					{},
					json({ ...typeBody(values), bookingMode: values.bookingMode })
				)
			),
		successMessage: t.saved,
	});
	const updateType = useApiMutation({
		invalidate,
		mutationFn: (input: { id: string; values: Values }) =>
			unwrap(
				api.admin.spaces.types[":id"].$patch(
					{ param: { id: input.id } },
					json(typeBody(input.values))
				)
			),
		successMessage: t.saved,
	});
	const createSpace = useApiMutation({
		invalidate,
		mutationFn: (values: Values) =>
			unwrap(
				api.admin.spaces.$post(
					{},
					json({ ...spaceBody(values), spaceTypeId: values.spaceTypeId })
				)
			),
		successMessage: t.saved,
	});
	const updateSpace = useApiMutation({
		invalidate,
		mutationFn: (input: { id: string; values: Values }) =>
			unwrap(
				api.admin.spaces[":id"].$patch(
					{ param: { id: input.id } },
					json(spaceBody(input.values))
				)
			),
		successMessage: t.saved,
	});
	const typeList = types.data?.items ?? [];
	const typeName = (id: string) =>
		localName(typeList.find((type) => type.id === id));
	return (
		<div>
			<PageHeader description={t.description} title={t.title} />
			<Section
				actions={
					<FormDialog
						onSubmit={createType.mutateAsync}
						title={t.newType}
						trigger={t.newType}
						triggerSize="sm"
						wide
					>
						<TypeFields />
					</FormDialog>
				}
				title={t.types}
			>
				<QueryView
					empty={t.emptyTypes}
					isEmpty={(data) => data.items.length === 0}
					query={types}
				>
					{(data) => (
						<TableWrap>
							<Table>
								<TableHeader>
									<TableRow>
										<TableHead>{t.nameEn}</TableHead>
										<TableHead>{t.bookingMode}</TableHead>
										<TableHead>{t.rules}</TableHead>
										<TableHead>{c.status}</TableHead>
										<TableHead>{c.actions}</TableHead>
									</TableRow>
								</TableHeader>
								<TableBody>
									{data.items.map((type) => (
										<TableRow key={type.id}>
											<TableCell className="font-medium">
												{localName(type)}
											</TableCell>
											<TableCell>
												{enumLabel(e, "mode", type.bookingMode)}
											</TableCell>
											<TableCell>
												{type.bookingMode === "slot" && type.slotMinutes
													? t.slotRule(type.slotMinutes)
													: t.dailyRule}
												{" · "}
												{t.deadline(type.cancellationDeadlineMinutes)}
											</TableCell>
											<TableCell>
												<StatusBadge
													tone={type.isActive ? "success" : "neutral"}
												>
													{type.isActive ? t.active : t.inactive}
												</StatusBadge>
											</TableCell>
											<TableCell>
												<FormDialog
													onSubmit={(values) =>
														updateType.mutateAsync({ id: type.id, values })
													}
													title={localName(type)}
													trigger={t.edit}
													triggerSize="sm"
													triggerVariant="outline"
													wide
												>
													<TypeFields type={type} />
												</FormDialog>
											</TableCell>
										</TableRow>
									))}
								</TableBody>
							</Table>
						</TableWrap>
					)}
				</QueryView>
			</Section>
			<Section
				actions={
					<FormDialog
						onSubmit={createSpace.mutateAsync}
						title={t.newSpace}
						trigger={t.newSpace}
						triggerSize="sm"
					>
						<SpaceFields locations={locationOptions} types={typeList} />
					</FormDialog>
				}
				title={t.spaces}
			>
				<QueryView
					empty={t.emptySpaces}
					isEmpty={(data) => data.items.length === 0}
					query={spaces}
				>
					{(data) => (
						<TableWrap>
							<Table>
								<TableHeader>
									<TableRow>
										<TableHead>{t.nameEn}</TableHead>
										<TableHead>{t.type}</TableHead>
										<TableHead>{t.capacity}</TableHead>
										<TableHead>{c.status}</TableHead>
										<TableHead>{c.actions}</TableHead>
									</TableRow>
								</TableHeader>
								<TableBody>
									{data.items.map((space) => (
										<TableRow key={space.id}>
											<TableCell>
												<div className="font-medium">{localName(space)}</div>
												<div className="text-muted-foreground" dir="ltr">
													{space.code}
												</div>
											</TableCell>
											<TableCell>{typeName(space.spaceTypeId)}</TableCell>
											<TableCell>{space.capacity}</TableCell>
											<TableCell>
												<StatusBadge
													tone={space.isActive ? "success" : "neutral"}
												>
													{space.isActive ? t.active : t.inactive}
												</StatusBadge>
											</TableCell>
											<TableCell>
												<FormDialog
													onSubmit={(values) =>
														updateSpace.mutateAsync({ id: space.id, values })
													}
													title={localName(space)}
													trigger={t.edit}
													triggerSize="sm"
													triggerVariant="outline"
												>
													<SpaceFields
														locations={locationOptions}
														space={space}
														types={typeList}
													/>
												</FormDialog>
											</TableCell>
										</TableRow>
									))}
								</TableBody>
							</Table>
						</TableWrap>
					)}
				</QueryView>
			</Section>
		</div>
	);
}
