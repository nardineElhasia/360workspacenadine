"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { toast } from "sonner";

import { ApiError, api, json, unwrap } from "@/lib/api";
import { useText } from "@/lib/i18n";
import { useErrorText } from "@/lib/query";

import { enqueueOperation } from "./offline-queue";
import type { Person } from "./person-picker";
import { denyReason, receptionText } from "./text";

export interface AccessOutcome {
	direction: "entry" | "exit";
	person: Person;
	queued: boolean;
	reason?: string | null;
	result: "granted" | "denied" | "queued";
}

/**
 * Manual entry/exit at the desk. Offline (or when no response arrives) the operation is
 * written to the IndexedDB queue first and synced later; the server decides then.
 */
export function useManualAccess() {
	const t = useText(receptionText);
	const errorText = useErrorText();
	const client = useQueryClient();
	const [pending, setPending] = useState(false);

	const record = useCallback(
		async (
			person: Person,
			direction: "entry" | "exit"
		): Promise<AccessOutcome | null> => {
			const owner =
				person.kind === "member"
					? { userId: person.id }
					: { guestId: person.id };
			const queue = async (): Promise<AccessOutcome> => {
				await enqueueOperation({
					...owner,
					kind: direction,
					label: person.name,
				});
				toast.warning(t.queuedOffline(person.name));
				return { direction, person, queued: true, result: "queued" };
			};
			setPending(true);
			try {
				if (!navigator.onLine) {
					return await queue();
				}
				const call =
					direction === "entry"
						? api.reception.entry.$post({}, json(owner))
						: api.reception.exit.$post({}, json(owner));
				const decision = (await unwrap(call)) as {
					reason?: string | null;
					result: "granted" | "denied";
				};
				if (decision.result === "granted") {
					toast.success(
						direction === "entry"
							? t.entryRecorded(person.name)
							: t.exitRecorded(person.name)
					);
				} else {
					toast.error(`${t.denied}: ${denyReason(t, decision.reason)}`);
				}
				await client.invalidateQueries({ queryKey: ["reception"] });
				return { direction, person, queued: false, ...decision };
			} catch (error) {
				if (error instanceof ApiError && error.isNetwork) {
					return await queue();
				}
				toast.error(errorText(error));
				return null;
			} finally {
				setPending(false);
			}
		},
		[client, errorText, t]
	);

	return { pending, record };
}
