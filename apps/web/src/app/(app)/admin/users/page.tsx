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
import { useState } from "react";
import { toast } from "sonner";

import {
	ConfirmButton,
	FormDialog,
	NativeSelect,
	PageHeader,
	QueryView,
	StatusBadge,
	TableWrap,
	TextInput,
} from "@/components/app/ui";
import { api, json, unwrap, unwrapAuth } from "@/lib/api";
import { authClient } from "@/lib/auth-client";
import { useFormat } from "@/lib/format";
import { useText } from "@/lib/i18n";
import { commonText, enumLabel, enumText } from "@/lib/messages/common";
import { useApiMutation } from "@/lib/query";
import { useAppSession } from "@/lib/session";

import { usersText } from "./text";

type Approval = "pending" | "approved" | "rejected";
type Role = "admin" | "receptionist" | "subscriber";

const APPROVAL_TONE = {
	approved: "success",
	pending: "warning",
	rejected: "danger",
} as const;

export default function AdminUsersPage() {
	const t = useText(usersText);
	const c = useText(commonText);
	const e = useText(enumText);
	const f = useFormat();
	const session = useAppSession();
	const [approval, setApproval] = useState<Approval | "">("pending");
	const [role, setRole] = useState<Role | "">("");

	const users = useInfiniteQuery({
		getNextPageParam: (page: { nextCursor: string | null }) =>
			page.nextCursor ?? undefined,
		initialPageParam: "",
		queryFn: ({ pageParam }) =>
			unwrap(
				api.admin.users.$get({
					query: {
						approval: approval || undefined,
						cursor: pageParam || undefined,
						limit: "50",
						role: role || undefined,
					},
				})
			),
		queryKey: ["admin", "users", approval, role],
	});

	const decide = useApiMutation({
		invalidate: [["admin", "users"]],
		mutationFn: (input: {
			decision: "approve" | "reject";
			id: string;
			reason?: string;
		}) =>
			unwrap(
				api.admin.users[":id"][":decision{approve|reject}"].$post(
					{ param: { decision: input.decision, id: input.id } },
					json(input.reason ? { reason: input.reason } : {})
				)
			),
		successMessage: false,
	});

	const ban = useBanMutation();

	const flat = users.data
		? { items: users.data.pages.flatMap((page) => page.items) }
		: undefined;

	return (
		<div>
			<PageHeader description={t.description} title={t.title} />
			<div className="mb-3 flex flex-wrap gap-2">
				<label
					className="flex items-center gap-2 text-sm"
					htmlFor="filter-approval"
				>
					{t.filterApproval}
					<NativeSelect
						className="w-40"
						data-testid="filter-approval"
						id="filter-approval"
						onChange={(event) =>
							setApproval(event.target.value as Approval | "")
						}
						value={approval}
					>
						<option value="">{c.all}</option>
						<option value="pending">{e.approval_pending}</option>
						<option value="approved">{e.approval_approved}</option>
						<option value="rejected">{e.approval_rejected}</option>
					</NativeSelect>
				</label>
				<label
					className="flex items-center gap-2 text-sm"
					htmlFor="filter-role"
				>
					{t.filterRole}
					<NativeSelect
						className="w-40"
						id="filter-role"
						onChange={(event) => setRole(event.target.value as Role | "")}
						value={role}
					>
						<option value="">{c.all}</option>
						<option value="subscriber">{e.role_subscriber}</option>
						<option value="receptionist">{e.role_receptionist}</option>
						<option value="admin">{e.role_admin}</option>
					</NativeSelect>
				</label>
			</div>
			<QueryView
				empty={t.empty}
				isEmpty={(data) => data.items.length === 0}
				query={{ ...users, data: flat }}
			>
				{(data) => (
					<>
						<TableWrap>
							<Table>
								<TableHeader>
									<TableRow>
										<TableHead>{t.name}</TableHead>
										<TableHead>{t.contact}</TableHead>
										<TableHead>{t.role}</TableHead>
										<TableHead>{t.approval}</TableHead>
										<TableHead>{t.registered}</TableHead>
										<TableHead>{c.actions}</TableHead>
									</TableRow>
								</TableHeader>
								<TableBody>
									{data.items.map((user) => (
										<TableRow data-user={user.email} key={user.id}>
											<TableCell className="font-medium">
												{user.name}
												{user.banned ? (
													<span className="ms-2">
														<StatusBadge tone="danger">{t.banned}</StatusBadge>
													</span>
												) : null}
											</TableCell>
											<TableCell>
												<div>{user.email}</div>
												<div className="text-muted-foreground" dir="ltr">
													{user.phone}
												</div>
											</TableCell>
											<TableCell>{enumLabel(e, "role", user.role)}</TableCell>
											<TableCell>
												<StatusBadge
													tone={
														APPROVAL_TONE[user.approvalStatus as Approval] ??
														"neutral"
													}
												>
													{enumLabel(e, "approval", user.approvalStatus)}
												</StatusBadge>
											</TableCell>
											<TableCell>{f.date(user.createdAt)}</TableCell>
											<TableCell>
												<div className="flex flex-wrap gap-1">
													{user.approvalStatus === "approved" ? null : (
														<ConfirmButton
															body={t.approveBody}
															label={t.approve}
															onConfirm={() =>
																decide.mutate(
																	{ decision: "approve", id: user.id },
																	{ onSuccess: () => toast.success(t.approved) }
																)
															}
															title={t.approveTitle(user.name)}
															variant="default"
														/>
													)}
													{user.approvalStatus === "pending" ? (
														<FormDialog
															onSubmit={(values) =>
																decide
																	.mutateAsync({
																		decision: "reject",
																		id: user.id,
																		reason: values.reason,
																	})
																	.then(() => toast.success(t.rejected))
															}
															submitLabel={t.reject}
															title={t.rejectTitle(user.name)}
															trigger={t.reject}
															triggerSize="sm"
															triggerVariant="outline"
														>
															<TextInput
																label={t.rejectReason}
																maxLength={500}
																name="reason"
															/>
														</FormDialog>
													) : null}
													{user.id === session.me.id ||
													user.role === "admin" ? null : (
														<BanControl ban={ban} user={user} />
													)}
												</div>
											</TableCell>
										</TableRow>
									))}
								</TableBody>
							</Table>
						</TableWrap>
						{users.hasNextPage ? (
							<Button
								className="mt-3"
								disabled={users.isFetchingNextPage}
								onClick={() => users.fetchNextPage()}
								variant="outline"
							>
								{users.isFetchingNextPage ? c.loading : c.more}
							</Button>
						) : null}
					</>
				)}
			</QueryView>
		</div>
	);
}

function BanControl({
	ban,
	user,
}: {
	ban: ReturnType<typeof useBanMutation>;
	user: { banned: boolean | null; id: string; name: string };
}) {
	const t = useText(usersText);
	if (user.banned) {
		return (
			<Button
				onClick={() =>
					ban.mutate(
						{ banned: false, id: user.id },
						{ onSuccess: () => toast.success(t.unbannedDone) }
					)
				}
				size="sm"
				variant="outline"
			>
				{t.unban}
			</Button>
		);
	}
	return (
		<FormDialog
			onSubmit={(values) =>
				ban
					.mutateAsync({ banned: true, id: user.id, reason: values.reason })
					.then(() => toast.success(t.bannedDone))
			}
			submitLabel={t.ban}
			title={t.banTitle(user.name)}
			trigger={t.ban}
			triggerSize="sm"
			triggerVariant="destructive"
		>
			<TextInput label={t.banReason} maxLength={300} name="reason" required />
		</FormDialog>
	);
}

function useBanMutation() {
	return useApiMutation({
		invalidate: [["admin", "users"]],
		mutationFn: (input: { banned: boolean; id: string; reason?: string }) =>
			input.banned
				? unwrapAuth(
						authClient.admin.banUser({
							banReason: input.reason,
							userId: input.id,
						})
					)
				: unwrapAuth(authClient.admin.unbanUser({ userId: input.id })),
		successMessage: false,
	});
}
