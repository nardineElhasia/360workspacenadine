import { serve } from "@hono/node-server";

import { Hono } from "hono";

import { createApp } from "./app";
import type { AppEnv } from "./context";
import { ENV } from "./env.server";
import { startWorker } from "./jobs/worker";
import { auth, db } from "./services";

const PORT = 3000;

/** On Vercel the app is exported as a fetch handler; jobs run through GET /api/cron/jobs. */
const ON_VERCEL = Boolean(process.env.VERCEL);

/**
 * Development-only routes (Day 11 AI Booking Playground). The specifier is not a string
 * literal, so the production bundler cannot follow it, and the branch never runs there.
 */
async function loadDevRoutes() {
	if (ENV.NODE_ENV === "production") {
		return;
	}
	// Built at runtime on purpose: the production bundler cannot resolve it, so the demo
	// and the Agent SDK never enter dist/ (verified by grep in docs/day-11/README.md).
	const playground = ["..", "demo", "day11", "http.ts"].join("/");
	const module = (await import(
		playground
	)) as typeof import("../demo/day11/http");
	return new Hono<AppEnv>().route("/ai", module.createDay11PlaygroundRoutes());
}

const app = createApp(
	{ auth, db },
	{
		corsOrigin: ENV.CORS_ORIGIN,
		cronSecret: ENV.CRON_SECRET,
		devRoutes: await loadDevRoutes(),
		trustedProxyHops: ENV.TRUSTED_PROXY_HOPS ?? 0,
	}
);

if (!ON_VERCEL) {
	serve({ fetch: app.fetch, port: PORT }, (info) => {
		console.log(`Server is running on http://localhost:${info.port}`);
	});

	// Scheduled jobs run in-process; the database queue makes extra instances safe.
	await startWorker(db);
}

export default app;
