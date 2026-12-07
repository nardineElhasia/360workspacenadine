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

import {
	ConfirmButton,
	EmptyNotice,
	PageHeader,
	QueryView,
	Section,
	StatCard,
	TableWrap,
} from "@/components/app/ui";
import type { Person } from "@/components/reception/person-picker";
import { receptionText } from "@/components/reception/text";
import { useManualAccess } from "@/components/reception/use-manual-access";
import { api, unwrap } from "@/lib/api";
import { useFormat } from "@/lib/format";
import { useText } from "@/lib/i18n";
import { commonText } from "@/lib/messages/common";
import { useApiMutation } from "@/lib/query";
import { useAppSession } from "@/lib/session";

import { occupancyText } from "./text";

const REFRESH_MS = 15_000;

type BookingAction = "check-out" | "vacate";

export default function OccupancyPage() {
	const t = useText(occupancyText);
	const r = useText(receptionText);
	const c = useText(commonText);
	const f = useFormat();
	const session = useAppSession();
	const canExit = session.can({ attendance: ["check-out"] });
	const { pending, record } = useManualAccess();

	const board = useQuery({
		queryFn: () => unwrap(api.reception.occupancy.$get()),
		queryKey: ["reception", "occupancy"],
		refetchInterval: REFRESH_MS,
	});
	const flagged = useQuery({
		queryFn: () =>
			unwrap(api.reception["open-visits"].$get({ query: { flagged: "true" } })),
		queryKey: ["reception", "open-visits", "flagged"],
		refetchInterval: REFRESH_MS,
	});

	const bookingAction = useApiMutation({
		invalidate: [["reception"]],
		mutationFn: (input: { action: BookingAction; id: string }) =>
			unwrap(
				api.reception.bookings[":id"][
					":action{check-in|check-out|vacate}"
				].$post({
					param: { action: input.action, id: input.id },
				})
			),
	});

	const exitPerson = (person: Person) => {
		record(person, "exit").catch(() => undefined);
	};

	return (
		<div>
			<PageHeader description={t.description} title={t.title} />
			<QueryView query={board} rows={6}>
				{(data) => {
					const names = new Map<string, string>();
					for (const person of data.inside) {
						const name = person.userName ?? person.guestName ?? t.unknown;
						if (person.userId) {
							names.set(person.userId, name);
						}
						if (person.guestId) {
							names.set(person.guestId, name);
						}
					}
					const nameOf = (userId: string | null, guestId: string | null) =>
						names.get(userId ?? guestId ?? "") ?? t.unknown;
					const spacesInUse = data.spaces.filter(
						(space) => space.inUse > 0
					).length;
					return (
						<>
							<p className="mb-3 text-muted-foreground text-xs">
								{t.updated(f.time(data.serverTime))}
							</p>
							<div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
								<StatCard
									label={t.peopleInside}
									value={f.number(data.inside.length)}
								/>
								<StatCard
									label={t.spacesInUse}
									value={`${f.number(spacesInUse)} / ${f.number(data.spaces.length)}`}
								/>
								<StatCard
									label={t.overtimeRunning}
									tone={data.overtime.length > 0 ? "warning" : undefined}
									value={f.number(data.overtime.length)}
								/>
								<StatCard
									label={t.flagged}
									tone={
										(flagged.data?.items.length ?? 0) > 0 ? "danger" : undefined
									}
									value={f.number(flagged.data?.items.length ?? 0)}
								/>
							</div>

							<Section title={t.overtimeTitle}>
								{data.overtime.length === 0 ? (
									<EmptyNotice>{t.noOvertime}</EmptyNotice>
								) : (
									<TableWrap>
										<Table>
											<TableHeader>
												<TableRow>
													<TableHead>{r.person}</TableHead>
													<TableHead>{t.scheduledEnd}</TableHead>
													<TableHead>{t.elapsed}</TableHead>
													<TableHead>{t.billable}</TableHead>
													<TableHead>{t.estimate}</TableHead>
													<TableHead>{c.actions}</TableHead>
												</TableRow>
											</TableHeader>
											<TableBody>
												{data.overtime.map((row) => (
													<TableRow
														data-overtime={row.bookingId}
														key={row.bookingId}
													>
														<TableCell>
															{nameOf(row.userId, row.guestId)}
														</TableCell>
														<TableCell>{f.time(row.scheduledEndAt)}</TableCell>
														<TableCell>
															{f.duration(row.elapsedMinutes ?? 0)}
														</TableCell>
														<TableCell>
															{f.duration(row.billableMinutes ?? 0)}
														</TableCell>
														<TableCell>
															{row.estimatedAmountDirham === null ? (
																<span className="text-muted-foreground text-xs">
																	{t.amountHidden}
																</span>
															) : (
																f.money(row.estimatedAmountDirham)
															)}
														</TableCell>
														<TableCell>
															<div className="flex flex-wrap gap-1">
																<ConfirmButton
																	body={t.vacateBody}
																	label={t.vacate}
																	onConfirm={() =>
																		bookingAction.mutate({
																			action: "vacate",
																			id: row.bookingId,
																		})
																	}
																	title={t.vacate}
																	variant="destructive"
																/>
																<ConfirmButton
																	label={t.checkOut}
																	onConfirm={() =>
																		bookingAction.mutate({
																			action: "check-out",
																			id: row.bookingId,
																		})
																	}
																	title={t.checkOut}
																/>
															</div>
														</TableCell>
													</TableRow>
												))}
											</TableBody>
										</Table>
									</TableWrap>
								)}
							</Section>

							<Section title={t.insideTitle}>
								{data.inside.length === 0 ? (
									<EmptyNotice>{t.noOneInside}</EmptyNotice>
								) : (
									<ul className="divide-y" data-testid="inside-list">
										{data.inside.map((person) => {
											const name =
												person.userName ?? person.guestName ?? t.unknown;
											const target: Person = {
												detail: "",
												id: person.userId ?? person.guestId ?? "",
												kind: person.userId ? "member" : "guest",
												name,
											};
											return (
												<li
													className="flex flex-wrap items-center gap-2 py-2 text-sm"
													key={person.visitId}
												>
													<span className="font-medium">{name}</span>
													<span className="text-muted-foreground">
														{person.userId ? r.member : r.guest} · {t.since}{" "}
														{f.time(person.checkedInAt)}
													</span>
													{canExit ? (
														<span className="ms-auto">
															<ConfirmButton
																disabled={pending}
																label={r.recordExit}
																onConfirm={() => exitPerson(target)}
																title={t.exitConfirm(name)}
															/>
														</span>
													) : null}
												</li>
											);
										})}
									</ul>
								)}
							</Section>

							<Section description={t.flaggedHelp} title={t.flaggedTitle}>
								<QueryView
									empty={t.noFlagged}
									isEmpty={(open) => open.items.length === 0}
									query={flagged}
								>
									{(open) => (
										<ul className="divide-y text-sm">
											{open.items.map((visit) => (
												<li
													className="flex flex-wrap items-center gap-2 py-2"
													key={visit.id}
												>
													<span className="font-medium">
														{nameOf(visit.userId, visit.guestId)}
													</span>
													<span className="text-muted-foreground">
														{t.since} {f.dateTime(visit.checkedInAt)}
													</span>
												</li>
											))}
										</ul>
									)}
								</QueryView>
							</Section>

							<div className="grid gap-4 lg:grid-cols-2">
								<Section title={t.spacesTitle}>
									<TableWrap>
										<Table>
											<TableHeader>
												<TableRow>
													<TableHead>{t.space}</TableHead>
													<TableHead>{t.inUse}</TableHead>
													<TableHead>{t.capacity}</TableHead>
												</TableRow>
											</TableHeader>
											<TableBody>
												{data.spaces.map((space) => (
													<TableRow key={space.id}>
														<TableCell>{space.code}</TableCell>
														<TableCell>{f.number(space.inUse)}</TableCell>
														<TableCell>{f.number(space.capacity)}</TableCell>
													</TableRow>
												))}
											</TableBody>
										</Table>
									</TableWrap>
								</Section>
								<Section title={t.locationsTitle}>
									<TableWrap>
										<Table>
											<TableHeader>
												<TableRow>
													<TableHead>{t.location}</TableHead>
													<TableHead>{t.people}</TableHead>
													<TableHead>{t.inUse}</TableHead>
													<TableHead>{t.capacity}</TableHead>
												</TableRow>
											</TableHeader>
											<TableBody>
												{data.locations.map((location) => (
													<TableRow key={location.id}>
														<TableCell>
															{location.code}{" "}
															<span className="text-muted-foreground text-xs">
																({t[`kind_${location.kind}`]})
															</span>
														</TableCell>
														<TableCell>{f.number(location.people)}</TableCell>
														<TableCell>{f.number(location.inUse)}</TableCell>
														<TableCell>{f.number(location.capacity)}</TableCell>
													</TableRow>
												))}
											</TableBody>
										</Table>
									</TableWrap>
								</Section>
							</div>
						</>
					);
				}}
			</QueryView>
		</div>
	);
}
