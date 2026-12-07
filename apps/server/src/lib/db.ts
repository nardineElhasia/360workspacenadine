import type { Database } from "@360workspacenadine/db";
import { auditLogs, notifications } from "@360workspacenadine/db/schema/system";

export type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
export type Executor = Database | Transaction;

type NotificationType = (typeof notifications.$inferInsert)["type"];

export interface AuditEntry {
	action: string;
	actorId: string | null;
	data?: Record<string, unknown>;
	entityId?: string;
	entityType: string;
	ipAddress?: string | null;
}

export async function writeAudit(executor: Executor, entry: AuditEntry) {
	await executor.insert(auditLogs).values(entry);
}

export async function notify(
	executor: Executor,
	userId: string,
	type: NotificationType,
	data: Record<string, unknown> = {},
	/** Business idempotency: the same event never notifies twice. */
	dedupeKey?: string
) {
	await executor
		.insert(notifications)
		.values({ data, dedupeKey, type, userId })
		.onConflictDoNothing();
}

/** Postgres errors that mean "try the whole transaction again": serialization failure, deadlock. */
const TRANSIENT_CODES = new Set(["40001", "40P01"]);
const RETRY_DELAY_MS = 25;

interface PgLikeError {
	cause?: { code?: string };
	code?: string;
}

export function isTransientDbError(error: unknown): boolean {
	if (typeof error !== "object" || error === null) {
		return false;
	}
	const { cause, code } = error as PgLikeError;
	const pgCode = cause?.code ?? code;
	return pgCode !== undefined && TRANSIENT_CODES.has(pgCode);
}

/**
 * Runs `work` in a transaction, retrying it from the start on transient errors.
 * Business errors (constraint violations) are never retried.
 */
export async function withTransaction<T>(
	db: Database,
	work: (tx: Transaction) => Promise<T>,
	attempts = 3
): Promise<T> {
	for (let attempt = 1; ; attempt += 1) {
		try {
			// biome-ignore lint/performance/noAwaitInLoops: retries are sequential by design.
			return await db.transaction(work);
		} catch (error) {
			if (attempt >= attempts || !isTransientDbError(error)) {
				throw error;
			}
			await new Promise((resolve) =>
				setTimeout(resolve, RETRY_DELAY_MS * attempt)
			);
		}
	}
}
