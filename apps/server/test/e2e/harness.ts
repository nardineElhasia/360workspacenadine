/// <reference lib="dom" />
/**
 * Browser end-to-end harness: a throwaway PostgreSQL database (`workspace360_e2e_test`),
 * the real API in-process on :3000 and `next dev` on :3001 (the web app's configured
 * origins), driven by system Chrome. Both ports must be free: stop `npm run dev` first.
 * Chrome: `CHROME_PATH`, or the default macOS install location.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { createAuth } from "@360workspacenadine/auth";
import type { Database } from "@360workspacenadine/db";
import { resetTestDatabase } from "@360workspacenadine/db/testing";
import { serve } from "@hono/node-server";
import puppeteer, { type Browser, type Page } from "puppeteer-core";

import { createApp } from "../../src/app";

export const DATABASE = "workspace360_e2e_test";
export const API_PORT = 3000;
export const WEB_PORT = 3001;
export const WEB = `http://localhost:${WEB_PORT}`;
const CHROME =
	process.env.CHROME_PATH ??
	"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const WEB_DIR = fileURLToPath(new URL("../../../web", import.meta.url));
const WEB_START_TIMEOUT_MS = 150_000;
const DEV_COMPILE_TIMEOUT_MS = 120_000;
const STOP_TIMEOUT_MS = 30_000;

export interface Stack {
	auth: ReturnType<typeof createAuth>;
	browser: Browser;
	db: Database;
	stop: () => Promise<void>;
}

const portFree = (port: number) =>
	new Promise<boolean>((resolve) => {
		const probe = createServer()
			.once("error", () => resolve(false))
			.once("listening", () => probe.close(() => resolve(true)))
			.listen(port);
	});

async function waitFor(url: string, timeoutMs: number) {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		try {
			// biome-ignore lint/performance/noAwaitInLoops: polling until the dev server is up.
			if ((await fetch(url)).ok) {
				return;
			}
		} catch {
			// not up yet
		}
		await new Promise((resolve) => setTimeout(resolve, 1000));
	}
	throw new Error(`${url} did not start within ${timeoutMs} ms`);
}

/** Resolves once nothing listens on the port, or at the deadline. */
async function waitForPortFree(port: number, deadline: number): Promise<void> {
	if ((await portFree(port)) || Date.now() >= deadline) {
		return;
	}
	await new Promise((resolve) => setTimeout(resolve, 500));
	await waitForPortFree(port, deadline);
}

/** `devRoutes`: development-only routes to mount (e.g. 360 Assistant with a scripted model). */
export async function startStack(
	options: { devRoutes?: Parameters<typeof createApp>[1]["devRoutes"] } = {}
): Promise<Stack> {
	if (!existsSync(CHROME)) {
		throw new Error(`Chrome not found at ${CHROME}; set CHROME_PATH`);
	}
	if (!((await portFree(API_PORT)) && (await portFree(WEB_PORT)))) {
		throw new Error("Ports 3000/3001 are busy: stop `npm run dev` first");
	}
	const db = await resetTestDatabase(DATABASE);
	const auth = createAuth(
		{
			// Test-only value; never used outside this throwaway database.
			BETTER_AUTH_SECRET: "test-secret-for-e2e-tests-only-0123456789abcdef",
			BETTER_AUTH_URL: `http://localhost:${API_PORT}`,
			CORS_ORIGIN: WEB,
		},
		db,
		[],
		{ rateLimit: false }
	);
	const app = createApp(
		{ auth, db },
		{
			corsOrigin: WEB,
			devRoutes: options.devRoutes,
			logRequests: false,
			rateLimitPerMinute: 10_000,
		}
	);
	const api = serve({ fetch: app.fetch, port: API_PORT });
	const web: ChildProcess = spawn(
		"npx",
		["next", "dev", "--port", String(WEB_PORT)],
		{
			cwd: WEB_DIR,
			detached: true,
			// Vitest sets NODE_ENV=test; the web app needs its development settings and this API.
			env: {
				...process.env,
				NEXT_PUBLIC_SERVER_URL: `http://localhost:${API_PORT}`,
				NODE_ENV: "development",
			},
			stdio: "ignore",
		}
	);
	await waitFor(`${WEB}/login`, WEB_START_TIMEOUT_MS);
	const browser = await puppeteer.launch({
		executablePath: CHROME,
		headless: true,
	});
	return {
		auth,
		browser,
		db,
		stop: async () => {
			await browser.close();
			if (web.pid) {
				try {
					process.kill(-web.pid, "SIGTERM");
				} catch {
					// Already gone.
				}
			}
			api.close();
			await db.$client.end();
			// The next suite starts its own `next dev`: wait until this one has released the port.
			await waitForPortFree(WEB_PORT, Date.now() + STOP_TIMEOUT_MS);
		},
	};
}

/** A page in a fresh browser context (no cookies), with the interface language set. */
export async function freshPage(
	browser: Browser,
	locale: "ar" | "en" = "en"
): Promise<Page> {
	const page = await (await browser.createBrowserContext()).newPage();
	// `next dev` compiles each route on its first visit; allow for that.
	page.setDefaultNavigationTimeout(DEV_COMPILE_TIMEOUT_MS);
	page.setDefaultTimeout(DEV_COMPILE_TIMEOUT_MS);
	await page.setCookie({ domain: "localhost", name: "locale", value: locale });
	return page;
}

/** Signs in through the login form and waits for the role's landing page. */
export async function signIn(page: Page, email: string, password: string) {
	await page.goto(`${WEB}/login`, { waitUntil: "networkidle0" });
	await page.waitForSelector("#email");
	await page.type("#email", email);
	await page.type("#password", password);
	await page.click("button[type=submit]");
	await page.waitForFunction(() => !location.pathname.startsWith("/login"), {
		timeout: 20_000,
	});
	// Let the role's landing redirect (e.g. /home → /reception) finish: navigating away
	// mid-redirect leaves requests the browser never reports as finished.
	await page.waitForSelector("main h1", { timeout: 120_000 });
	await page.waitForNetworkIdle({ idleTime: 800, timeout: 120_000 });
}
