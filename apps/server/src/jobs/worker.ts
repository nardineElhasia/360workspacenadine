import { randomUUID } from "node:crypto";
import type { Database } from "@360workspacenadine/db";

import { HANDLERS, type JobHandler, readSetting } from "./handlers";
import { claim, complete, fail, type Job } from "./queue";
import { scheduleDue } from "./schedule";

const DEFAULT_LEASE_MS = 5 * 60_000;
const DEFAULT_BATCH = 10;

export interface WorkerOptions {
	batch?: number;
	handlers?: Record<string, JobHandler[]>;
	leaseMs?: number;
	workerId?: string;
}

async function runJob(
	db: Database,
	job: Job,
	workerId: string,
	handlers: Record<string, JobHandler[]>
) {
	try {
		const steps = handlers[job.kind];
		if (!steps) {
			throw new Error(`No handler for job kind ${job.kind}`);
		}
		for (const step of steps) {
			// biome-ignore lint/performance/noAwaitInLoops: steps of one job run in order.
			await step(db);
		}
		await complete(db, job, workerId);
		return "succeeded" as const;
	} catch (error) {
		await fail(db, job, workerId, error);
		return "failed" as const;
	}
}

/** Claims one batch and runs it; returns how many jobs succeeded or failed. */
export async function runOnce(db: Database, options: WorkerOptions = {}) {
	const workerId = options.workerId ?? `worker-${randomUUID()}`;
	const handlers = options.handlers ?? HANDLERS;
	const claimed = await claim(
		db,
		workerId,
		options.batch ?? DEFAULT_BATCH,
		options.leaseMs ?? DEFAULT_LEASE_MS
	);
	const outcomes: ("succeeded" | "failed")[] = [];
	for (const job of claimed) {
		// biome-ignore lint/performance/noAwaitInLoops: one job at a time keeps database load predictable.
		outcomes.push(await runJob(db, job, workerId, handlers));
	}
	return {
		failed: outcomes.filter((o) => o === "failed").length,
		succeeded: outcomes.filter((o) => o === "succeeded").length,
	};
}

/** Starts the in-process scheduler + worker loop; returns a stop function. */
export async function startWorker(
	db: Database,
	log: (message: string) => void = console.error
) {
	const pollSeconds = await readSetting(db, "jobs.pollSeconds", 30);
	const workerId = `worker-${randomUUID()}`;
	let busy = false;
	const tick = async () => {
		if (busy) {
			return;
		}
		busy = true;
		try {
			await scheduleDue(db);
			const result = await runOnce(db, { workerId });
			if (result.failed > 0) {
				log(`jobs: ${result.failed} failed (see jobs.last_error)`);
			}
		} catch (error) {
			log(
				`jobs: tick failed: ${error instanceof Error ? error.message : String(error)}`
			);
		} finally {
			busy = false;
		}
	};
	const timer = setInterval(tick, pollSeconds * 1000);
	timer.unref();
	await tick();
	return () => clearInterval(timer);
}
