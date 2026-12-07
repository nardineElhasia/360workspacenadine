import type { Database } from "@360workspacenadine/db";
import { jobs } from "@360workspacenadine/db/schema/jobs";
import { and, eq, sql } from "drizzle-orm";

export type Job = typeof jobs.$inferSelect;

export interface EnqueueInput {
	dedupeKey: string;
	kind: string;
	maxAttempts?: number;
	payload?: Record<string, unknown>;
	runAt?: Date;
}

const BASE_BACKOFF_MS = 30_000;
const MAX_BACKOFF_MS = 60 * 60_000;

/** Idempotent: a second enqueue with the same dedupe key is ignored. Returns true if inserted. */
export async function enqueue(db: Database, input: EnqueueInput) {
	const inserted = await db
		.insert(jobs)
		.values(input)
		.onConflictDoNothing({ target: jobs.dedupeKey })
		.returning({ id: jobs.id });
	return inserted.length > 0;
}

/**
 * Claims due jobs for one worker. SKIP LOCKED lets several workers poll at once
 * without taking the same row; a running job whose lease expired (worker crash)
 * is claimable again.
 */
export async function claim(
	db: Database,
	workerId: string,
	limit: number,
	leaseMs: number
): Promise<Job[]> {
	const result = await db.execute(sql`
		update ${jobs} set
			status = 'running',
			attempts = ${jobs.attempts} + 1,
			locked_by = ${workerId},
			locked_until = now() + make_interval(secs => ${leaseMs / 1000})
		where ${jobs.id} in (
			select id from ${jobs}
			where (status = 'queued' and run_at <= now())
			   or (status = 'running' and locked_until < now())
			order by run_at, id
			limit ${limit}
			for update skip locked
		)
		returning id`);
	const ids = (result as unknown as { rows: { id: string }[] }).rows.map(
		(row) => Number(row.id)
	);
	if (ids.length === 0) {
		return [];
	}
	return await db.query.jobs.findMany({
		orderBy: { id: "asc" },
		where: { id: { in: ids } },
	});
}

/** Marks a job done, only if this worker still holds its lease. */
export async function complete(db: Database, job: Job, workerId: string) {
	await db
		.update(jobs)
		.set({
			finishedAt: new Date(),
			lastError: null,
			lockedBy: null,
			lockedUntil: null,
			status: "succeeded",
		})
		.where(
			and(
				eq(jobs.id, job.id),
				eq(jobs.lockedBy, workerId),
				eq(jobs.status, "running")
			)
		);
}

/** Records the failure; requeues with exponential backoff or gives up after max attempts. */
export async function fail(
	db: Database,
	job: Job,
	workerId: string,
	error: unknown
) {
	const message = error instanceof Error ? error.message : String(error);
	const exhausted = job.attempts >= job.maxAttempts;
	const backoff = Math.min(
		BASE_BACKOFF_MS * 2 ** (job.attempts - 1),
		MAX_BACKOFF_MS
	);
	await db
		.update(jobs)
		.set({
			finishedAt: exhausted ? new Date() : null,
			lastError: message.slice(0, 2000),
			lockedBy: null,
			lockedUntil: null,
			runAt: exhausted ? job.runAt : new Date(Date.now() + backoff),
			status: exhausted ? "dead" : "queued",
		})
		.where(
			and(
				eq(jobs.id, job.id),
				eq(jobs.lockedBy, workerId),
				eq(jobs.status, "running")
			)
		);
}
