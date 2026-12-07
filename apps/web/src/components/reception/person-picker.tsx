"use client";

import { Button } from "@360workspacenadine/ui/components/button";
import { Input } from "@360workspacenadine/ui/components/input";
import { useQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { useDeferredValue, useId, useState } from "react";

import { ErrorNotice, StatusBadge } from "@/components/app/ui";
import { api, unwrap } from "@/lib/api";
import { useFormat } from "@/lib/format";
import { useText } from "@/lib/i18n";

import { receptionText } from "./text";

export interface Person {
	detail: string;
	id: string;
	kind: "member" | "guest";
	name: string;
}

const MIN_QUERY = 2;

/** Search approved members and/or guests and pick one. */
export function PersonPicker({
	kinds = ["member", "guest"],
	onChange,
	value,
}: {
	kinds?: readonly ("member" | "guest")[];
	onChange: (person: Person | null) => void;
	value: Person | null;
}) {
	const t = useText(receptionText);
	const inputId = useId();
	const [kind, setKind] = useState<"member" | "guest">(kinds[0] ?? "member");
	const [text, setText] = useState("");
	const q = useDeferredValue(text.trim());
	const enabled = q.length >= MIN_QUERY && !value;

	const results = useQuery({
		enabled,
		queryFn: async (): Promise<Person[]> => {
			if (kind === "member") {
				const page = await unwrap(
					api.admin.users.$get({
						query: { approval: "approved", limit: "10", q, role: "subscriber" },
					})
				);
				return page.items.map((user) => ({
					detail: [user.phone, user.email].filter(Boolean).join(" · "),
					id: user.id,
					kind: "member",
					name: user.name,
				}));
			}
			const guests = await unwrap(api.reception.guests.$get({ query: { q } }));
			return guests.items.map((guest) => ({
				detail: [guest.phone, guest.email].filter(Boolean).join(" · "),
				id: guest.id,
				kind: "guest",
				name: guest.fullName,
			}));
		},
		queryKey: ["reception", "person-search", kind, q],
	});

	if (value) {
		return (
			<div
				className="flex flex-wrap items-center gap-2 border p-2 text-sm"
				data-testid="selected-person"
			>
				<StatusBadge tone={value.kind === "member" ? "info" : "neutral"}>
					{value.kind === "member" ? t.member : t.guest}
				</StatusBadge>
				<span className="font-medium">{value.name}</span>
				<span className="text-muted-foreground" dir="ltr">
					{value.detail}
				</span>
				<Button
					className="ms-auto"
					onClick={() => onChange(null)}
					size="sm"
					type="button"
					variant="outline"
				>
					{t.change}
				</Button>
			</div>
		);
	}

	return (
		<div className="space-y-2">
			{kinds.length > 1 ? (
				<div className="flex gap-1" role="radiogroup">
					{kinds.map((option) => (
						<Button
							aria-checked={kind === option}
							key={option}
							onClick={() => setKind(option)}
							role="radio"
							size="sm"
							type="button"
							variant={kind === option ? "default" : "outline"}
						>
							{option === "member" ? t.member : t.guest}
						</Button>
					))}
				</div>
			) : null}
			<label className="sr-only" htmlFor={inputId}>
				{kind === "member" ? t.searchMembers : t.searchGuests}
			</label>
			<div className="relative">
				<Search
					aria-hidden
					className="pointer-events-none absolute start-2 top-2 size-4 text-muted-foreground"
				/>
				<Input
					autoComplete="off"
					className="ps-8"
					data-testid="person-search"
					id={inputId}
					onChange={(event) => setText(event.target.value)}
					placeholder={kind === "member" ? t.searchMembers : t.searchGuests}
					value={text}
				/>
			</div>
			{q.length < MIN_QUERY ? (
				<p className="text-muted-foreground text-xs">{t.searchHint}</p>
			) : null}
			{results.isError ? (
				<ErrorNotice error={results.error} onRetry={() => results.refetch()} />
			) : null}
			{enabled && results.data ? (
				<SearchResults
					onPick={(person) => {
						onChange(person);
						setText("");
					}}
					people={results.data}
				/>
			) : null}
		</div>
	);
}

function SearchResults({
	onPick,
	people,
}: {
	onPick: (person: Person) => void;
	people: Person[];
}) {
	const t = useText(receptionText);
	if (people.length === 0) {
		return <p className="text-muted-foreground text-sm">{t.noMatches}</p>;
	}
	return (
		<ul className="divide-y border">
			{people.map((person) => (
				<li key={person.id}>
					<button
						className="flex w-full flex-wrap items-center gap-2 p-2 text-start text-sm hover:bg-muted"
						data-person={person.name}
						onClick={() => onPick(person)}
						type="button"
					>
						<span className="font-medium">{person.name}</span>
						<span className="text-muted-foreground" dir="ltr">
							{person.detail}
						</span>
					</button>
				</li>
			))}
		</ul>
	);
}

/** Unpaid-charges standing of a member, as the server's policy sees it. */
export function StandingNote({ userId }: { userId: string }) {
	const t = useText(receptionText);
	const f = useFormat();
	const standing = useQuery({
		queryFn: () =>
			unwrap(api.admin.users[":id"].standing.$get({ param: { id: userId } })),
		queryKey: ["reception", "standing", userId],
	});
	const { data } = standing;
	if (!data || data.outstandingDirham <= 0) {
		return null;
	}
	return (
		<div
			className="space-y-1 border border-amber-500/40 bg-amber-500/10 p-2 text-sm"
			data-testid="standing-note"
			role="status"
		>
			<p>{t.standingWarning(f.money(data.outstandingDirham))}</p>
			{data.exempt ? <p>{t.standingExempt}</p> : null}
			{data.restrictions.entry ? <p>{t.standingEntryBlocked}</p> : null}
			{data.restrictions.bookings ? <p>{t.standingBookingsBlocked}</p> : null}
		</div>
	);
}
