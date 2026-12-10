/**
 * Keeps the 360 Assistant conversation for this browser tab, so it survives minimizing,
 * moving between pages and reloads. Stored per signed-in user (a different account in
 * the same tab never sees it) and cleared by "New conversation". Nothing here is sent
 * anywhere; cards re-read their data from the APIs when shown.
 */
import type { BookingState } from "./conversation";

const VERSION = 1;
const MAX_MESSAGES = 60;

export interface StoredChat<M> {
	booked: boolean;
	bookingActive: boolean;
	messages: M[];
	state: BookingState;
}

const keyOf = (userId: string) => `360-assistant:v${VERSION}:${userId}`;

export function loadChat<M>(userId: string): StoredChat<M> | null {
	try {
		const raw = sessionStorage.getItem(keyOf(userId));
		if (!raw) {
			return null;
		}
		const value = JSON.parse(raw) as StoredChat<M>;
		return Array.isArray(value.messages) && value.messages.length > 0
			? value
			: null;
	} catch {
		return null;
	}
}

export function saveChat<M>(userId: string, chat: StoredChat<M>) {
	try {
		sessionStorage.setItem(
			keyOf(userId),
			JSON.stringify({
				...chat,
				// The first entry is the welcome; keep it and the latest messages.
				messages: [
					...chat.messages.slice(0, 1),
					...chat.messages.slice(1).slice(1 - MAX_MESSAGES),
				],
			})
		);
	} catch {
		// Storage full or blocked: the conversation simply is not kept.
	}
}

export function clearChat(userId: string) {
	try {
		sessionStorage.removeItem(keyOf(userId));
	} catch {
		// Nothing to clear.
	}
}
