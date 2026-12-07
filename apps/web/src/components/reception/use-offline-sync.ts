"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";

import { ApiError } from "@/lib/api";

import {
	listQueued,
	type OfflineOperation,
	type SyncOutcome,
	syncQueue,
	useDeviceKey,
	useQueuedCount,
} from "./offline-queue";

const SERVER_ERROR = 500;
const FIRST_RETRY_MS = 5000;
const MAX_RETRY_MS = 120_000;

/** Live list of queued operations (oldest first). */
export function useQueuedOperations() {
	const count = useQueuedCount();
	const [items, setItems] = useState<OfflineOperation[]>([]);
	useEffect(() => {
		if (count === 0) {
			setItems([]);
			return;
		}
		let current = true;
		listQueued()
			.then((rows) => {
				if (current) {
					setItems(rows);
				}
			})
			.catch(() => undefined);
		return () => {
			current = false;
		};
	}, [count]);
	return items;
}

/**
 * Uploads the queue on demand and automatically when the browser comes back online.
 * Network and server errors retry with backoff; a 4xx stops and is shown (it needs staff).
 */
export function useOfflineSync() {
	const [deviceKey] = useDeviceKey();
	const queued = useQueuedCount();
	const client = useQueryClient();
	const [syncing, setSyncing] = useState(false);
	const [outcomes, setOutcomes] = useState<SyncOutcome[]>([]);
	const [error, setError] = useState<unknown>(null);
	const retryMs = useRef(FIRST_RETRY_MS);
	const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	const running = useRef<boolean>(false);

	const sync = useCallback(async () => {
		if (running.current || !deviceKey) {
			return;
		}
		running.current = true;
		setSyncing(true);
		clearTimeout(timer.current);
		try {
			const results = await syncQueue(deviceKey);
			setOutcomes((previous) => [...results, ...previous].slice(0, 200));
			setError(null);
			retryMs.current = FIRST_RETRY_MS;
			await client.invalidateQueries({ queryKey: ["reception"] });
		} catch (problem) {
			setError(problem);
			const transient =
				problem instanceof ApiError &&
				(problem.isNetwork || problem.status >= SERVER_ERROR);
			if (transient) {
				const wait = retryMs.current;
				retryMs.current = Math.min(wait * 2, MAX_RETRY_MS);
				timer.current = setTimeout(() => {
					sync().catch(() => undefined);
				}, wait);
			}
		} finally {
			running.current = false;
			setSyncing(false);
		}
	}, [client, deviceKey]);

	useEffect(() => {
		const onOnline = () => {
			sync().catch(() => undefined);
		};
		window.addEventListener("online", onOnline);
		return () => {
			window.removeEventListener("online", onOnline);
			clearTimeout(timer.current);
		};
	}, [sync]);

	// Something queued while we are online (e.g. the request failed): try once.
	useEffect(() => {
		if (queued > 0 && navigator.onLine) {
			sync().catch(() => undefined);
		}
	}, [queued, sync]);

	return { deviceKey, error, outcomes, queued, sync, syncing };
}
