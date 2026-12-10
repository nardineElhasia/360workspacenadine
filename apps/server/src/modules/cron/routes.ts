import { timingSafeEqual } from "node:crypto";

import { Hono } from "hono";

import type { AppEnv } from "../../context";
import { scheduleDue } from "../../jobs/schedule";
import { runOnce } from "../../jobs/worker";
import { errorBody } from "../../lib/errors";

const MAX_BATCHES = 5;
const BEARER_PREFIX = /^Bearer /i;

function sameSecret(given: string, expected: string): boolean {
	const a = Buffer.from(given);
	const b = Buffer.from(expected);
	return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Serverless replacement for the in-process worker: one call enqueues what is due and runs
 * a few batches. Idempotent (dedupe keys + leases), so overlapping calls are safe. Disabled
 * (503) without a secret; wrong or missing bearer token is 401.
 */
export function cronJobRoutes(secret: string | undefined) {
	return new Hono<AppEnv>().get("/jobs", async (c) => {
		if (!secret) {
			return c.json(
				errorBody("SERVICE_UNAVAILABLE", "Scheduled jobs are disabled"),
				503
			);
		}
		const bearer =
			c.req.header("authorization")?.replace(BEARER_PREFIX, "") ?? "";
		if (!sameSecret(bearer, secret)) {
			return c.json(errorBody("UNAUTHENTICATED", "Invalid cron secret"), 401);
		}
		const { db } = c.var.deps;
		await scheduleDue(db);
		let succeeded = 0;
		let failed = 0;
		for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
			// biome-ignore lint/performance/noAwaitInLoops: batches run one after another.
			const result = await runOnce(db);
			succeeded += result.succeeded;
			failed += result.failed;
			if (result.succeeded + result.failed === 0) {
				break;
			}
		}
		return c.json({ failed, succeeded });
	});
}
