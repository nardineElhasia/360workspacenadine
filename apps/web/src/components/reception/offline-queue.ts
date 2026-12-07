"use client";

/**
 * Reception offline queue (docs/ARCHITECTURE.md, "Offline queue requirements"): entry and
 * exit operations recorded while the server cannot be reached are written to IndexedDB
 * before the interface confirms them, never edited or reordered, uploaded oldest first in
 * batches of at most 100 with the scanner device key and the staff session, and deleted
 * only after the server returned an outcome (applied, review or duplicate).
 */
import { useCallback, useSyncExternalStore } from "react";

import { api, json, unwrap } from "@/lib/api";

export interface OfflineOperation {
	createdAt: string;
	guestId?: string;
	id: string;
	kind: "entry" | "exit";
	/** Shown in the queue only; never sent. */
	label: string;
	occurredAt: string;
	userId?: string;
}

export interface SyncOutcome {
	duplicate: boolean;
	id: string;
	label: string;
	reviewReason: string | null;
	status: "applied" | "review" | "rejected";
}

const DB_NAME = "360space-reception";
const STORE = "offlineOperations";
const DEVICE_KEY_STORAGE = "360space.receptionDeviceKey";
const CHANGE_EVENT = "360space:offline-queue";
const MAX_BATCH = 100;

function openDb(): Promise<IDBDatabase> {
	return new Promise((resolve, reject) => {
		const request = indexedDB.open(DB_NAME, 1);
		request.onupgradeneeded = () => {
			const store = request.result.createObjectStore(STORE, { keyPath: "id" });
			store.createIndex("createdAt", "createdAt");
		};
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});
}

async function withStore<T>(
	mode: IDBTransactionMode,
	run: (store: IDBObjectStore) => IDBRequest<T> | undefined
): Promise<T | undefined> {
	const db = await openDb();
	try {
		return await new Promise<T | undefined>((resolve, reject) => {
			const tx = db.transaction(STORE, mode);
			const request = run(tx.objectStore(STORE));
			tx.oncomplete = () => resolve(request?.result);
			tx.onerror = () => reject(tx.error);
			tx.onabort = () => reject(tx.error);
		});
	} finally {
		db.close();
	}
}

const notify = () => window.dispatchEvent(new Event(CHANGE_EVENT));

/** Stores an operation; resolves only once it is durably written. */
export async function enqueueOperation(
	input: Omit<OfflineOperation, "createdAt" | "id" | "occurredAt">
): Promise<OfflineOperation> {
	const now = new Date().toISOString();
	const operation: OfflineOperation = {
		...input,
		createdAt: now,
		id: crypto.randomUUID(),
		occurredAt: now,
	};
	await withStore("readwrite", (store) => store.add(operation));
	notify();
	return operation;
}

export async function listQueued(): Promise<OfflineOperation[]> {
	const rows =
		(await withStore<OfflineOperation[]>("readonly", (store) =>
			store.index("createdAt").getAll()
		)) ?? [];
	return rows;
}

async function removeQueued(ids: readonly string[]) {
	await withStore("readwrite", (store) => {
		for (const id of ids) {
			store.delete(id);
		}
	});
	notify();
}

/** Uploads the queue oldest first; returns the server's outcome per operation. */
export async function syncQueue(deviceKey: string): Promise<SyncOutcome[]> {
	const outcomes: SyncOutcome[] = [];
	let queued = await listQueued();
	while (queued.length > 0) {
		const batch = queued.slice(0, MAX_BATCH);
		const labels = new Map(batch.map((op) => [op.id, op.label]));
		// biome-ignore lint/performance/noAwaitInLoops: batches go in order, oldest first.
		const response = await unwrap(
			api.reception.offline.sync.$post(
				{},
				{
					...json({
						operations: batch.map(
							({ guestId, id, kind, occurredAt, userId }) => ({
								guestId,
								id,
								kind,
								occurredAt,
								userId,
							})
						),
					}),
					headers: {
						"Content-Type": "application/json",
						"X-Device-Key": deviceKey,
					},
				}
			)
		);
		const results = response.results as Omit<SyncOutcome, "label">[];
		await removeQueued(results.map((result) => result.id));
		for (const result of results) {
			outcomes.push({ ...result, label: labels.get(result.id) ?? "" });
		}
		queued = await listQueued();
	}
	return outcomes;
}

let cachedCount = 0;
const refreshCount = async () => {
	cachedCount = (await listQueued()).length;
};

function subscribeQueue(onChange: () => void) {
	const handler = () => {
		refreshCount()
			.then(onChange)
			.catch(() => undefined);
	};
	handler();
	window.addEventListener(CHANGE_EVENT, handler);
	return () => window.removeEventListener(CHANGE_EVENT, handler);
}

/** Number of operations waiting to be uploaded (live). */
export function useQueuedCount() {
	return useSyncExternalStore(
		subscribeQueue,
		() => cachedCount,
		() => 0
	);
}

function subscribeKey(onChange: () => void) {
	window.addEventListener(CHANGE_EVENT, onChange);
	window.addEventListener("storage", onChange);
	return () => {
		window.removeEventListener(CHANGE_EVENT, onChange);
		window.removeEventListener("storage", onChange);
	};
}

/**
 * The reception scanner's device key on this browser (created by an admin, shown once).
 * Kept in localStorage on the dedicated reception computer only.
 */
export function useDeviceKey() {
	const key = useSyncExternalStore(
		subscribeKey,
		() => localStorage.getItem(DEVICE_KEY_STORAGE) ?? "",
		() => ""
	);
	const save = useCallback((value: string) => {
		if (value) {
			localStorage.setItem(DEVICE_KEY_STORAGE, value.trim());
		} else {
			localStorage.removeItem(DEVICE_KEY_STORAGE);
		}
		notify();
	}, []);
	return [key, save] as const;
}
