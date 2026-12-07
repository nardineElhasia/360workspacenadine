"use client";

import { Button } from "@360workspacenadine/ui/components/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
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
import { type FormEvent, useState } from "react";
import { toast } from "sonner";

import {
	FormDialog,
	PageHeader,
	QueryView,
	Section,
	SelectInput,
	TableWrap,
	TextInput,
} from "@/components/app/ui";
import { api, json, unwrap, unwrapAuth } from "@/lib/api";
import { authClient } from "@/lib/auth-client";
import { useText } from "@/lib/i18n";
import { commonText, enumLabel, enumText } from "@/lib/messages/common";
import { useApiMutation } from "@/lib/query";
import type { StaffPermission } from "@/lib/session";

import { staffText } from "./text";

const PERMISSIONS: readonly StaffPermission[] = [
	"payment.read",
	"payment.record",
	"payment.installment",
	"payment.refund",
	"report.finance",
	"charge.discount",
	"charge.waive",
	"charge.adjust",
	"charge.approve",
	"attendance.correct_entry",
	"attendance.correct_exit",
	"attendance.review",
];

const staffKey = ["admin", "staff"] as const;

function PermissionsDialog({ id, name }: { id: string; name: string }) {
	const t = useText(staffText);
	const c = useText(commonText);
	const [open, setOpen] = useState(false);
	const grants = useQuery({
		enabled: open,
		queryFn: () =>
			unwrap(api.admin.staff[":id"].permissions.$get({ param: { id } })),
		queryKey: [...staffKey, id, "permissions"],
	});
	const limit = useQuery({
		enabled: open,
		queryFn: () =>
			unwrap(api.admin.staff[":id"]["discount-limit"].$get({ param: { id } })),
		queryKey: [...staffKey, id, "discount-limit"],
	});
	const toggle = useApiMutation({
		invalidate: [[...staffKey, id]],
		mutationFn: (input: { grant: boolean; permission: StaffPermission }) => {
			const route = api.admin.staff[":id"].permissions[":permission"];
			const param = { param: { id, permission: input.permission } };
			return unwrap(input.grant ? route.$put(param) : route.$delete(param));
		},
		onSuccess: (_result, input) =>
			toast.success(input.grant ? t.granted : t.revoked),
		successMessage: false,
	});
	const saveLimit = useApiMutation({
		invalidate: [[...staffKey, id]],
		mutationFn: (maxPercent: number) =>
			unwrap(
				api.admin.staff[":id"]["discount-limit"].$put(
					{ param: { id } },
					json({ maxPercent })
				)
			),
		successMessage: t.limitSaved,
	});
	const held = new Set(grants.data?.items.map((item) => item.permission));
	const onLimit = (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		const value = new FormData(event.currentTarget).get("maxPercent");
		saveLimit.mutate(Number(value));
	};
	return (
		<Dialog onOpenChange={setOpen} open={open}>
			<DialogTrigger render={<Button size="sm" variant="outline" />}>
				{t.manage}
			</DialogTrigger>
			<DialogContent className="sm:max-w-lg">
				<DialogHeader>
					<DialogTitle>{t.permissionsTitle(name)}</DialogTitle>
					<DialogDescription>{t.description}</DialogDescription>
				</DialogHeader>
				<div className="max-h-[60vh] space-y-4 overflow-y-auto">
					<QueryView query={grants}>
						{() => (
							<ul className="grid gap-1.5">
								{PERMISSIONS.map((permission) => (
									<li key={permission}>
										<label className="flex items-start gap-2 text-sm">
											<input
												checked={held.has(permission)}
												className="mt-0.5 size-4"
												data-permission={permission}
												disabled={toggle.isPending}
												onChange={(event) =>
													toggle.mutate({
														grant: event.target.checked,
														permission,
													})
												}
												type="checkbox"
											/>
											<span>
												{t[permission]}
												<span
													className="ms-2 text-muted-foreground text-xs"
													dir="ltr"
												>
													{permission}
												</span>
											</span>
										</label>
									</li>
								))}
							</ul>
						)}
					</QueryView>
					<QueryView query={limit}>
						{(data) => (
							<form
								className="flex flex-wrap items-end gap-2"
								onSubmit={onLimit}
							>
								<div className="w-48">
									<TextInput
										defaultValue={data.maxPercent}
										hint={t.discountHint}
										label={t.discountLimit}
										max={100}
										min={0}
										name="maxPercent"
										required
										type="number"
									/>
								</div>
								<Button disabled={saveLimit.isPending} size="sm" type="submit">
									{saveLimit.isPending ? c.loading : t.saveLimit}
								</Button>
							</form>
						)}
					</QueryView>
				</div>
			</DialogContent>
		</Dialog>
	);
}

function StaffTable({
	staffRole: role,
	title,
}: {
	staffRole: "receptionist" | "admin";
	title: string;
}) {
	const t = useText(staffText);
	const c = useText(commonText);
	const people = useQuery({
		queryFn: () =>
			unwrap(api.admin.users.$get({ query: { limit: "100", role } })),
		queryKey: [...staffKey, "list", role],
	});
	return (
		<Section title={title}>
			<QueryView
				empty={t.empty}
				isEmpty={(data) => data.items.length === 0}
				query={people}
			>
				{(data) => (
					<TableWrap>
						<Table>
							<TableHeader>
								<TableRow>
									<TableHead>{t.name}</TableHead>
									<TableHead>{t.email}</TableHead>
									<TableHead>{t.phone}</TableHead>
									{role === "receptionist" ? (
										<TableHead>{c.actions}</TableHead>
									) : null}
								</TableRow>
							</TableHeader>
							<TableBody>
								{data.items.map((person) => (
									<TableRow data-staff={person.email} key={person.id}>
										<TableCell className="font-medium">{person.name}</TableCell>
										<TableCell>{person.email}</TableCell>
										<TableCell dir="ltr">{person.phone}</TableCell>
										{role === "receptionist" ? (
											<TableCell>
												<PermissionsDialog id={person.id} name={person.name} />
											</TableCell>
										) : null}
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

export default function AdminStaffPage() {
	const t = useText(staffText);
	const e = useText(enumText);
	const create = useApiMutation({
		invalidate: [staffKey, ["admin", "users"]],
		mutationFn: (values: Record<string, string>) =>
			unwrapAuth(
				authClient.admin.createUser({
					data: { phone: values.phone },
					email: values.email,
					name: values.name,
					password: values.password,
					// The client plugin only knows the default roles; the server validates against all three.
					role: (values.role === "admin" ? "admin" : "receptionist") as "admin",
				})
			),
		successMessage: t.created,
	});
	return (
		<div>
			<PageHeader
				actions={
					<FormDialog
						description={t.createHint}
						onSubmit={(values) => create.mutateAsync(values)}
						title={t.createTitle}
						trigger={t.create}
					>
						<TextInput label={t.name} minLength={2} name="name" required />
						<TextInput label={t.email} name="email" required type="email" />
						<TextInput
							dir="ltr"
							label={t.phone}
							name="phone"
							required
							type="tel"
						/>
						<TextInput
							autoComplete="new-password"
							label={t.password}
							maxLength={128}
							minLength={10}
							name="password"
							required
							type="password"
						/>
						<SelectInput
							defaultValue="receptionist"
							label={t.role}
							name="role"
							options={[
								{
									label: enumLabel(e, "role", "receptionist"),
									value: "receptionist",
								},
								{ label: enumLabel(e, "role", "admin"), value: "admin" },
							]}
						/>
					</FormDialog>
				}
				description={t.description}
				title={t.title}
			/>
			<StaffTable staffRole="receptionist" title={t.receptionists} />
			<StaffTable staffRole="admin" title={t.admins} />
		</div>
	);
}
