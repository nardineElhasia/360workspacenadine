"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { NativeSelect, TextInput } from "@/components/app/ui";
import { api, unwrap } from "@/lib/api";
import { defineText, useText } from "@/lib/i18n";

const DAY_MS = 86_400_000;

export const sharedText = defineText({
	ar: {
		chooseMember: "اختر مشتركًا",
		defaultValue: "القيمة الافتراضية للنظام",
		from: "من",
		member: "المشترك",
		no: "لا",
		noMatches: "لا توجد نتائج",
		searchMember: "ابحث بالاسم أو البريد أو الهاتف",
		to: "إلى",
		yes: "نعم",
	},
	en: {
		chooseMember: "Choose a member",
		defaultValue: "System default",
		from: "From",
		member: "Member",
		no: "No",
		noMatches: "No matches",
		searchMember: "Search by name, email or phone",
		to: "To",
		yes: "Yes",
	},
});

/** YYYY-MM-DD for a date input, in the browser's calendar. */
export const dayInput = (date: Date) => {
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

/** Start of a YYYY-MM-DD day as an ISO instant (with offset), for range queries. */
export const dayStartIso = (day: string) =>
	new Date(`${day}T00:00:00`).toISOString();

/** [from, to) range state: `to` is exclusive, so the end day is included. */
export function useDayRange(days = 30) {
	const today = new Date();
	const [fromDay, setFromDay] = useState(
		dayInput(new Date(today.getTime() - (days - 1) * DAY_MS))
	);
	const [toDay, setToDay] = useState(dayInput(today));
	const from = dayStartIso(fromDay);
	const to = new Date(
		new Date(`${toDay}T00:00:00`).getTime() + DAY_MS
	).toISOString();
	return { from, fromDay, setFromDay, setToDay, to, toDay };
}

export function DayRangeFields({
	range,
}: {
	range: ReturnType<typeof useDayRange>;
}) {
	const t = useText(sharedText);
	return (
		<div className="flex flex-wrap items-end gap-2">
			<div className="w-40">
				<TextInput
					label={t.from}
					max={range.toDay}
					name="from"
					onChange={(event) =>
						event.target.value && range.setFromDay(event.target.value)
					}
					type="date"
					value={range.fromDay}
				/>
			</div>
			<div className="w-40">
				<TextInput
					label={t.to}
					min={range.fromDay}
					name="to"
					onChange={(event) =>
						event.target.value && range.setToDay(event.target.value)
					}
					type="date"
					value={range.toDay}
				/>
			</div>
		</div>
	);
}

/** Integer from a form field; empty → null. */
export const intOrNull = (value: string | undefined) =>
	value === undefined || value === "" ? null : Math.trunc(Number(value));

/** Searchable select of approved members; the chosen id is submitted under `name`. */
export function MemberPicker({
	name = "userId",
	required = true,
}: {
	name?: string;
	required?: boolean;
}) {
	const t = useText(sharedText);
	const [q, setQ] = useState("");
	const members = useQuery({
		enabled: q.trim().length >= 2,
		queryFn: () =>
			unwrap(
				api.admin.users.$get({
					query: {
						approval: "approved",
						limit: "20",
						q: q.trim(),
						role: "subscriber",
					},
				})
			),
		queryKey: ["admin", "users", "search", q.trim()],
	});
	const items = members.data?.items ?? [];
	return (
		<div className="grid gap-2">
			<TextInput
				label={t.member}
				onChange={(event) => setQ(event.target.value)}
				placeholder={t.searchMember}
				type="search"
				value={q}
			/>
			<NativeSelect aria-label={t.chooseMember} name={name} required={required}>
				<option value="">
					{items.length || q.length < 2 ? t.chooseMember : t.noMatches}
				</option>
				{items.map((member) => (
					<option key={member.id} value={member.id}>
						{member.name} — {member.email}
					</option>
				))}
			</NativeSelect>
		</div>
	);
}

/** Labelled checkbox that submits "on" when checked. */
export function CheckField({
	defaultChecked,
	label,
	name,
}: {
	defaultChecked?: boolean;
	label: string;
	name: string;
}) {
	return (
		<label className="flex items-center gap-2 text-sm">
			<input
				className="size-4"
				defaultChecked={defaultChecked}
				name={name}
				type="checkbox"
			/>
			{label}
		</label>
	);
}

/** Proportional CSS bar for simple reports (no chart library). */
export function Bar({ max, value }: { max: number; value: number }) {
	const percent = max > 0 ? Math.round((value / max) * 100) : 0;
	return (
		<div aria-hidden className="h-2 w-full bg-muted">
			<div className="h-2 bg-primary" style={{ width: `${percent}%` }} />
		</div>
	);
}
