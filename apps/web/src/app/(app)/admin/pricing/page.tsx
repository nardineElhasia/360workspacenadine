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
import { useState } from "react";

import { CheckField, intOrNull } from "@/components/admin/shared";
import {
	ConfirmButton,
	FormDialog,
	PageHeader,
	QueryView,
	Section,
	SelectInput,
	StatusBadge,
	TableWrap,
	TextInput,
} from "@/components/app/ui";
import { api, json, unwrap } from "@/lib/api";
import { dinarsToDirhams, dirhamsToDinars, useFormat } from "@/lib/format";
import { useLocalName, useText } from "@/lib/i18n";
import { commonText } from "@/lib/messages/common";
import { useApiMutation } from "@/lib/query";

import { pricingText } from "./text";

type Values = Partial<Record<string, string>>;
const pricingKey = ["admin", "pricing"] as const;

const fetchPolicies = () => unwrap(api.admin.overtime.policies.$get());
type Policy = Awaited<ReturnType<typeof fetchPolicies>>["items"][number];

function useCatalog() {
	const localName = useLocalName();
	const types = useQuery({
		queryFn: () =>
			unwrap(api.spaces.types.$get({ query: { includeInactive: "true" } })),
		queryKey: ["admin", "spaces", "types"],
	});
	const spaces = useQuery({
		queryFn: () =>
			unwrap(api.spaces.$get({ query: { includeInactive: "true" } })),
		queryKey: ["admin", "spaces", "list"],
	});
	const plans = useQuery({
		queryFn: () =>
			unwrap(api.plans.$get({ query: { includeInactive: "true" } })),
		queryKey: ["admin", "plans"],
	});
	const typeList = types.data?.items ?? [];
	const spaceList = spaces.data?.items ?? [];
	const planList = plans.data?.items ?? [];
	return {
		planList,
		planName: (id: string | null) =>
			localName(planList.find((plan) => plan.id === id)),
		spaceList,
		spaceName: (id: string | null) =>
			localName(spaceList.find((space) => space.id === id)),
		typeList,
		typeName: (id: string | null) =>
			localName(typeList.find((type) => type.id === id)),
	};
}

function GuestRates() {
	const t = useText(pricingText);
	const c = useText(commonText);
	const f = useFormat();
	const localName = useLocalName();
	const catalog = useCatalog();
	const [history, setHistory] = useState(false);
	const rates = useQuery({
		queryFn: () => {
			// The route reads `includeRetired` itself, so the client does not type the query.
			const args = { query: { includeRetired: String(history) } };
			return unwrap(api.admin["guest-rates"].$get(args));
		},
		queryKey: [...pricingKey, "guest-rates", history],
	});
	const publish = useApiMutation({
		invalidate: [pricingKey],
		mutationFn: (values: Values) => {
			const [scope, id] = (values.scope ?? "").split(":");
			return unwrap(
				api.admin["guest-rates"].$post(
					{},
					json({
						kind: values.kind,
						priceDirham: dinarsToDirhams(values.price ?? "0"),
						spaceId: scope === "space" ? id : undefined,
						spaceTypeId: scope === "type" ? id : undefined,
						unitMinutes:
							values.kind === "room_fee"
								? intOrNull(values.unitMinutes)
								: undefined,
					})
				)
			);
		},
		successMessage: t.published,
	});
	const retire = useApiMutation({
		invalidate: [pricingKey],
		mutationFn: (id: string) =>
			unwrap(api.admin["guest-rates"][":id"].retire.$post({ param: { id } })),
		successMessage: t.retired,
	});
	const scopeLabel = (rate: {
		spaceId: string | null;
		spaceTypeId: string | null;
	}) => {
		if (rate.spaceId) {
			return `${t.space}: ${catalog.spaceName(rate.spaceId)}`;
		}
		return rate.spaceTypeId
			? `${t.spaceType}: ${catalog.typeName(rate.spaceTypeId)}`
			: t.scopeAll;
	};
	return (
		<Section
			actions={
				<FormDialog
					onSubmit={publish.mutateAsync}
					title={t.publish}
					trigger={t.publish}
					triggerSize="sm"
				>
					<SelectInput
						label={t.kind}
						name="kind"
						options={[
							{ label: t.kindDayPass, value: "day_pass" },
							{ label: t.kindRoomFee, value: "room_fee" },
						]}
					/>
					<TextInput
						label={t.price}
						min={0}
						name="price"
						required
						step="0.001"
						type="number"
					/>
					<TextInput
						label={t.unitMinutes}
						max={1440}
						min={1}
						name="unitMinutes"
						type="number"
					/>
					<SelectInput
						label={t.scope}
						name="scope"
						options={[
							...catalog.typeList.map((type) => ({
								label: `${t.spaceType}: ${localName(type)}`,
								value: `type:${type.id}`,
							})),
							...catalog.spaceList.map((space) => ({
								label: `${t.space}: ${localName(space)}`,
								value: `space:${space.id}`,
							})),
						]}
						placeholder={t.scopeAll}
					/>
				</FormDialog>
			}
			description={t.description}
			title={t.guestRates}
		>
			<label className="mb-3 flex items-center gap-2 text-sm">
				<input
					checked={history}
					className="size-4"
					onChange={(event) => setHistory(event.target.checked)}
					type="checkbox"
				/>
				{t.showHistory}
			</label>
			<QueryView
				empty={t.emptyRates}
				isEmpty={(data) => data.items.length === 0}
				query={rates}
			>
				{(data) => (
					<TableWrap>
						<Table>
							<TableHeader>
								<TableRow>
									<TableHead>{t.kind}</TableHead>
									<TableHead>{t.price}</TableHead>
									<TableHead>{t.scope}</TableHead>
									<TableHead>{t.since}</TableHead>
									<TableHead>{c.status}</TableHead>
									<TableHead>{c.actions}</TableHead>
								</TableRow>
							</TableHeader>
							<TableBody>
								{data.items.map((rate) => (
									<TableRow key={rate.id}>
										<TableCell>
											{rate.kind === "day_pass" ? t.kindDayPass : t.kindRoomFee}
										</TableCell>
										<TableCell>
											{f.money(rate.priceDirham)}
											{rate.unitMinutes
												? ` / ${f.duration(rate.unitMinutes)}`
												: ""}
										</TableCell>
										<TableCell>{scopeLabel(rate)}</TableCell>
										<TableCell>{f.dateTime(rate.createdAt)}</TableCell>
										<TableCell>
											<StatusBadge
												tone={rate.retiredAt ? "neutral" : "success"}
											>
												{rate.retiredAt
													? `${t.ended} ${f.date(rate.retiredAt)}`
													: t.active}
											</StatusBadge>
										</TableCell>
										<TableCell>
											{rate.retiredAt ? null : (
												<ConfirmButton
													body={t.retireBody}
													label={t.retire}
													onConfirm={() => retire.mutate(rate.id)}
													title={t.retireTitle}
												/>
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

const policyBody = (values: Values) => ({
	autoChargeCapDirham: values.capDirham
		? dinarsToDirhams(values.capDirham)
		: null,
	autoChargeCapMinutes: intOrNull(values.capMinutes),
	graceMinutes: intOrNull(values.graceMinutes) ?? 0,
	isActive: values.isActive === "on",
	maxExtensionMinutes: intOrNull(values.maxExtensionMinutes),
	name: values.name,
	noticeMinutes: intOrNull(values.noticeMinutes) ?? 0,
	planId: values.planId ?? null,
	priority: intOrNull(values.priority) ?? 0,
	rateDirhamPerHour: dinarsToDirhams(values.rate ?? "0"),
	rounding: values.rounding,
	spaceTypeId: values.spaceTypeId ?? null,
	unitMinutes: intOrNull(values.unitMinutes) ?? 1,
});

function PolicyFields({
	catalog,
	policy,
}: {
	catalog: ReturnType<typeof useCatalog>;
	policy?: Policy;
}) {
	const t = useText(pricingText);
	const localName = useLocalName();
	return (
		<>
			<p className="text-muted-foreground text-xs">{t.capRequired}</p>
			<div className="grid gap-3 sm:grid-cols-2">
				<TextInput
					defaultValue={policy?.name}
					label={t.name}
					maxLength={120}
					name="name"
					required
				/>
				<TextInput
					defaultValue={policy ? dirhamsToDinars(policy.rateDirhamPerHour) : ""}
					label={t.rate}
					min={0.001}
					name="rate"
					required
					step="0.001"
					type="number"
				/>
				<TextInput
					defaultValue={policy?.unitMinutes ?? 15}
					label={t.unit}
					max={240}
					min={1}
					name="unitMinutes"
					type="number"
				/>
				<SelectInput
					defaultValue={policy?.rounding ?? "half_up"}
					label={t.rounding}
					name="rounding"
					options={[
						{ label: t.roundHalfUp, value: "half_up" },
						{ label: t.roundUp, value: "up" },
						{ label: t.roundDown, value: "down" },
					]}
				/>
				<TextInput
					defaultValue={policy?.graceMinutes ?? 0}
					label={t.grace}
					max={1440}
					min={0}
					name="graceMinutes"
					type="number"
				/>
				<TextInput
					defaultValue={policy?.noticeMinutes ?? 15}
					label={t.notice}
					max={1440}
					min={0}
					name="noticeMinutes"
					type="number"
				/>
				<TextInput
					defaultValue={policy?.maxExtensionMinutes ?? ""}
					label={t.maxExtension}
					max={1440}
					min={1}
					name="maxExtensionMinutes"
					type="number"
				/>
				<TextInput
					defaultValue={policy?.priority ?? 0}
					label={t.priority}
					max={1000}
					min={-1000}
					name="priority"
					type="number"
				/>
				<TextInput
					defaultValue={
						policy?.autoChargeCapDirham
							? dirhamsToDinars(policy.autoChargeCapDirham)
							: ""
					}
					label={t.capDirham}
					min={0.001}
					name="capDirham"
					step="0.001"
					type="number"
				/>
				<TextInput
					defaultValue={policy?.autoChargeCapMinutes ?? ""}
					label={t.capMinutes}
					max={1440}
					min={1}
					name="capMinutes"
					type="number"
				/>
				<SelectInput
					defaultValue={policy?.spaceTypeId ?? ""}
					label={t.spaceType}
					name="spaceTypeId"
					options={catalog.typeList.map((type) => ({
						label: localName(type),
						value: type.id,
					}))}
					placeholder={t.anyType}
				/>
				<SelectInput
					defaultValue={policy?.planId ?? ""}
					label={t.plan}
					name="planId"
					options={catalog.planList.map((plan) => ({
						label: localName(plan),
						value: plan.id,
					}))}
					placeholder={t.anyPlan}
				/>
			</div>
			<CheckField
				defaultChecked={policy?.isActive ?? true}
				label={t.policyActive}
				name="isActive"
			/>
		</>
	);
}

function OvertimePolicies() {
	const t = useText(pricingText);
	const c = useText(commonText);
	const f = useFormat();
	const catalog = useCatalog();
	const policies = useQuery({
		queryFn: fetchPolicies,
		queryKey: [...pricingKey, "overtime"],
	});
	const create = useApiMutation({
		invalidate: [pricingKey],
		mutationFn: (values: Values) =>
			unwrap(api.admin.overtime.policies.$post({}, json(policyBody(values)))),
		successMessage: t.saved,
	});
	const update = useApiMutation({
		invalidate: [pricingKey],
		mutationFn: (input: { id: string; values: Values }) =>
			unwrap(
				api.admin.overtime.policies[":id"].$patch(
					{ param: { id: input.id } },
					json(policyBody(input.values))
				)
			),
		successMessage: t.saved,
	});
	return (
		<Section
			actions={
				<FormDialog
					onSubmit={create.mutateAsync}
					title={t.newPolicy}
					trigger={t.newPolicy}
					triggerSize="sm"
					wide
				>
					<PolicyFields catalog={catalog} />
				</FormDialog>
			}
			description={t.overtimeHint}
			title={t.overtime}
		>
			<QueryView
				empty={t.emptyPolicies}
				isEmpty={(data) => data.items.length === 0}
				query={policies}
			>
				{(data) => (
					<TableWrap>
						<Table>
							<TableHeader>
								<TableRow>
									<TableHead>{t.name}</TableHead>
									<TableHead>{t.rate}</TableHead>
									<TableHead>{t.scope}</TableHead>
									<TableHead>{t.caps}</TableHead>
									<TableHead>{c.status}</TableHead>
									<TableHead>{c.actions}</TableHead>
								</TableRow>
							</TableHeader>
							<TableBody>
								{data.items.map((policy) => (
									<TableRow key={policy.id}>
										<TableCell className="font-medium">{policy.name}</TableCell>
										<TableCell>
											{t.perHour(f.money(policy.rateDirhamPerHour))} ·{" "}
											{f.duration(policy.unitMinutes)}
										</TableCell>
										<TableCell>
											{policy.spaceTypeId
												? catalog.typeName(policy.spaceTypeId)
												: t.anyType}{" "}
											·{" "}
											{policy.planId
												? catalog.planName(policy.planId)
												: t.anyPlan}
										</TableCell>
										<TableCell>
											{[
												policy.autoChargeCapDirham
													? f.money(policy.autoChargeCapDirham)
													: null,
												policy.autoChargeCapMinutes
													? f.duration(policy.autoChargeCapMinutes)
													: null,
											]
												.filter(Boolean)
												.join(" · ") || c.none}
										</TableCell>
										<TableCell>
											<StatusBadge
												tone={policy.isActive ? "success" : "neutral"}
											>
												{policy.isActive ? t.policyActive : t.ended}
											</StatusBadge>
										</TableCell>
										<TableCell>
											<FormDialog
												onSubmit={(values) =>
													update.mutateAsync({ id: policy.id, values })
												}
												title={policy.name}
												trigger={t.edit}
												triggerSize="sm"
												triggerVariant="outline"
												wide
											>
												<PolicyFields catalog={catalog} policy={policy} />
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
	);
}

export default function AdminPricingPage() {
	const t = useText(pricingText);
	return (
		<div>
			<PageHeader title={t.title} />
			<GuestRates />
			<OvertimePolicies />
		</div>
	);
}
