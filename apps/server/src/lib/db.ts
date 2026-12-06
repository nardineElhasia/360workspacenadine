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
	data: Record<string, unknown> = {}
) {
	await executor.insert(notifications).values({ data, type, userId });
}
