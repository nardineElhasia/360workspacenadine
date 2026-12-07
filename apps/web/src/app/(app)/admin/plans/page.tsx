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
	SelectInput,
	StatusBadge,
	TableWrap,
	TextAreaInput,
	TextInput,
} from "@/components/app/ui";
import { api, json, unwrap } from "@/lib/api";
import { dinarsToDirhams, dirhamsToDinars, useFormat } from "@/lib/format";
import { useLocalName, useText } from "@/lib/i18n";
import { commonText, enumLabel, enumText } from "@/lib/messages/common";
import { useApiMutation } from "@/lib/query";

import { plansText } from "./text";

const CREDIT_TYPES = ["meeting_minutes", "printing_pages"] as const;
const plansKey = ["admin", "plans"] as const;

type Plan = Awaited<ReturnType<typeof fetchPlans>>["items"][number];

const fetchPlans = () =>
	unwrap(api.plans.$get({ query: { includeInactive: "true" } }));

/** Form values → API body (prices in dinars become dirhams; empty credit rows are dropped). */
function planBody(values: Partial<Record<string, string>>) {
	const credits = CREDIT_TYPES.flatMap((type) => {
		const amount = intOrNull(values[`${type}.amount`]);
		if (!amount) {
			return [];
		}
		const rollover = (values[`${type}.rollover`] ?? "none") as
			| "none"
			| "limited"
			| "full";
		return [
			{
				amount,
				creditType: type,
				renewal: (values[`${type}.renewal`] ?? "monthly") as "once" | "monthly",
				rollover,
				rolloverMax:
					rollover === "limited"
						? intOrNull(values[`${type}.rolloverMax`])
						: null,
				rolloverValidDays:
					rollover === "none"
						? null
						: intOrNull(values[`${type}.rolloverValidDays`]),
			},
		];
	});
	return {
		billingUnit: values.billingUnit,
		code: values.code,
		credits,
		descriptionAr: values.descriptionAr ?? null,
		descriptionEn: values.descriptionEn ?? null,
		durationDays: Number(values.durationDays),
		internetMbps: intOrNull(values.internetMbps),
		isActive: values.isActive === "on",
		maxActiveBookings: intOrNull(values.maxActiveBookings),
		maxAdvanceDays: intOrNull(values.maxAdvanceDays),
		nameAr: values.nameAr,
		nameEn: values.nameEn,
		priceDirham: dinarsToDirhams(values.price ?? "0"),
		sortOrder: intOrNull(values.sortOrder) ?? 0,
	};
}

function PlanFields({ plan }: { plan?: Plan }) {
	const t = useText(plansText);
	const e = useText(enumText);
	return (
		<>
			<div className="grid gap-3 sm:grid-cols-2">
				<TextInput
					defaultValue={plan?.nameAr}
					label={t.nameAr}
					name="nameAr"
					required
				/>
				<TextInput
					defaultValue={plan?.nameEn}
					label={t.nameEn}
					name="nameEn"
					required
				/>
				<TextInput
					defaultValue={plan?.code}
					dir="ltr"
					label={t.code}
					name="code"
					pattern="[a-z0-9][a-z0-9\-]{1,39}"
					required
				/>
				<SelectInput
					defaultValue={plan?.billingUnit ?? "month"}
					label={t.billingUnit}
					name="billingUnit"
					options={[
						{ label: t.unitMonth, value: "month" },
						{ label: t.unitDay, value: "day" },
					]}
				/>
				<TextInput
					defaultValue={plan?.durationDays ?? 30}
					label={t.durationDays}
					min={1}
					name="durationDays"
					required
					type="number"
				/>
				<TextInput
					defaultValue={plan ? dirhamsToDinars(plan.priceDirham) : ""}
					label={t.price}
					min={0}
					name="price"
					required
					step="0.001"
					type="number"
				/>
				<TextInput
					defaultValue={plan?.internetMbps ?? ""}
					label={t.internet}
					min={0}
					name="internetMbps"
					type="number"
				/>
				<TextInput
					defaultValue={plan?.maxActiveBookings ?? ""}
					label={t.maxActiveBookings}
					min={1}
					name="maxActiveBookings"
					placeholder={t.unlimited}
					type="number"
				/>
				<TextInput
					defaultValue={plan?.maxAdvanceDays ?? ""}
					label={t.maxAdvanceDays}
					min={0}
					name="maxAdvanceDays"
					placeholder={t.unlimited}
					type="number"
				/>
				<TextInput
					defaultValue={plan?.sortOrder ?? 0}
					label={t.sortOrder}
					min={0}
					name="sortOrder"
					type="number"
				/>
			</div>
			<CheckField
				defaultChecked={plan?.isActive ?? true}
				label={t.active}
				name="isActive"
			/>
			<TextAreaInput
				defaultValue={plan?.descriptionAr ?? ""}
				label={t.descriptionAr}
				maxLength={1000}
				name="descriptionAr"
			/>
			<TextAreaInput
				defaultValue={plan?.descriptionEn ?? ""}
				label={t.descriptionEn}
				maxLength={1000}
				name="descriptionEn"
			/>
			<fieldset className="grid gap-3 border p-2">
				<legend className="px-1 font-medium text-sm">{t.credits}</legend>
				{CREDIT_TYPES.map((type) => {
					const credit = plan?.credits.find((item) => item.creditType === type);
					return (
						<div className="grid gap-2 sm:grid-cols-3" key={type}>
							<p className="font-medium text-sm sm:col-span-3">
								{enumLabel(e, "credit", type)}
							</p>
							<TextInput
								defaultValue={credit?.amount ?? ""}
								label={t.amount}
								min={1}
								name={`${type}.amount`}
								type="number"
							/>
							<SelectInput
								defaultValue={credit?.renewal ?? "monthly"}
								label={t.renewal}
								name={`${type}.renewal`}
								options={[
									{ label: t.renewMonthly, value: "monthly" },
									{ label: t.renewOnce, value: "once" },
								]}
							/>
							<SelectInput
								defaultValue={credit?.rollover ?? "none"}
								label={t.rollover}
								name={`${type}.rollover`}
								options={[
									{ label: t.rollNone, value: "none" },
									{ label: t.rollLimited, value: "limited" },
									{ label: t.rollFull, value: "full" },
								]}
							/>
							<TextInput
								defaultValue={credit?.rolloverMax ?? ""}
								label={t.rolloverMax}
								min={1}
								name={`${type}.rolloverMax`}
								type="number"
							/>
							<TextInput
								defaultValue={credit?.rolloverValidDays ?? ""}
								label={t.rolloverValidDays}
								min={1}
								name={`${type}.rolloverValidDays`}
								type="number"
							/>
						</div>
					);
				})}
			</fieldset>
		</>
	);
}

export default function AdminPlansPage() {
	const t = useText(plansText);
	const c = useText(commonText);
	const e = useText(enumText);
	const f = useFormat();
	const localName = useLocalName();
	const plans = useQuery({ queryFn: fetchPlans, queryKey: plansKey });
	const create = useApiMutation({
		invalidate: [plansKey, ["plans"]],
		mutationFn: (values: Record<string, string>) =>
			unwrap(api.admin.plans.$post({}, json(planBody(values)))),
		successMessage: t.created,
	});
	const update = useApiMutation({
		invalidate: [plansKey, ["plans"]],
		mutationFn: (input: { id: string; values: Record<string, string> }) =>
			unwrap(
				api.admin.plans[":id"].$patch(
					{ param: { id: input.id } },
					json(planBody(input.values))
				)
			),
		successMessage: t.updated,
	});
	return (
		<div>
			<PageHeader
				actions={
					<FormDialog
						onSubmit={(values) => create.mutateAsync(values)}
						title={t.createTitle}
						trigger={t.create}
						wide
					>
						<PlanFields />
					</FormDialog>
				}
				description={t.description}
				title={t.title}
			/>
			<QueryView
				empty={t.empty}
				isEmpty={(data) => data.items.length === 0}
				query={plans}
			>
				{(data) => (
					<TableWrap>
						<Table>
							<TableHeader>
								<TableRow>
									<TableHead>{t.nameEn}</TableHead>
									<TableHead>{t.price}</TableHead>
									<TableHead>{t.durationDays}</TableHead>
									<TableHead>{t.credits}</TableHead>
									<TableHead>{c.status}</TableHead>
									<TableHead>{c.actions}</TableHead>
								</TableRow>
							</TableHeader>
							<TableBody>
								{data.items.map((plan) => (
									<TableRow data-plan={plan.code} key={plan.id}>
										<TableCell>
											<div className="font-medium">{localName(plan)}</div>
											<div className="text-muted-foreground" dir="ltr">
												{plan.code}
											</div>
										</TableCell>
										<TableCell>
											{f.money(plan.priceDirham)}{" "}
											<span className="text-muted-foreground">
												{t.perUnit(
													plan.billingUnit === "day" ? t.unitDay : t.unitMonth
												)}
											</span>
										</TableCell>
										<TableCell>{t.days(plan.durationDays)}</TableCell>
										<TableCell>
											{plan.credits.length === 0
												? c.none
												: plan.credits
														.map(
															(credit) =>
																`${enumLabel(e, "credit", credit.creditType)}: ${f.number(credit.amount)}`
														)
														.join(" · ")}
										</TableCell>
										<TableCell>
											<StatusBadge tone={plan.isActive ? "success" : "neutral"}>
												{plan.isActive ? t.active : t.inactive}
											</StatusBadge>
										</TableCell>
										<TableCell>
											<FormDialog
												onSubmit={(values) =>
													update.mutateAsync({ id: plan.id, values })
												}
												title={t.editTitle(localName(plan))}
												trigger={t.edit}
												triggerSize="sm"
												triggerVariant="outline"
												wide
											>
												<PlanFields plan={plan} />
											</FormDialog>
										</TableCell>
									</TableRow>
								))}
							</TableBody>
						</Table>
					</TableWrap>
				)}
			</QueryView>
		</div>
	);
}
