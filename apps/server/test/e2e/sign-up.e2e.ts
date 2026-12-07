/// <reference lib="dom" />
/**
 * Registration end to end: Chrome → Next.js sign-up form → Hono + Better Auth → PostgreSQL.
 * Uses its own database (`workspace360_e2e_test`), never the development one. The API runs
 * in-process on :3000 and `next dev` on :3001 (the web app's configured origins), so both
 * ports must be free: stop `npm run dev` first. Run: `npm run test:e2e -w server`.
 * Chrome: `CHROME_PATH`, or the default macOS install location.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { createAuth } from "@360workspacenadine/auth";
import type { Database } from "@360workspacenadine/db";
import { account, user } from "@360workspacenadine/db/schema/auth";
import { resetTestDatabase } from "@360workspacenadine/db/testing";
import { serve } from "@hono/node-server";
import { eq } from "drizzle-orm";
import puppeteer, {
	type Browser,
	type HTTPRequest,
	type Page,
} from "puppeteer-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createApp } from "../../src/app";

const DATABASE = "workspace360_e2e_test";
const API_PORT = 3000;
const WEB_PORT = 3001;
const WEB = `http://localhost:${WEB_PORT}`;
const SIGN_UP = "/api/auth/sign-up/email";
const CHROME =
	process.env.CHROME_PATH ??
	"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const WEB_DIR = fileURLToPath(new URL("../../../web", import.meta.url));
const SLOW_RESPONSE_MS = 1500;

type Plan = "pass" | "slow" | "server-500" | "drop" | "invalid-name";

let db: Database;
let browser: Browser;
let web: ChildProcess | undefined;
let api: ReturnType<typeof serve> | undefined;
let page: Page;
let plan: Plan = "pass";
let posts = 0;

const valid = {
	email: "e2e.subscriber@example.test",
	name: "E2E Subscriber",
	password: "correct-horse-battery",
	phone: "+218 91-555-0101",
};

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

async function route(request: HTTPRequest) {
	const isSignUp =
		request.method() === "POST" && request.url().includes(SIGN_UP);
	if (!isSignUp) {
		await request.continue();
		return;
	}
	posts += 1;
	if (plan === "server-500") {
		await request.respond({
			body: JSON.stringify({ message: "Internal error" }),
			contentType: "application/json",
			headers: {
				"Access-Control-Allow-Credentials": "true",
				"Access-Control-Allow-Origin": WEB,
			},
			status: 500,
		});
		return;
	}
	if (plan === "drop") {
		await request.abort("connectionreset");
		return;
	}
	if (plan === "invalid-name") {
		// Bypasses the browser checks to prove the server validates on its own.
		const body = JSON.parse(request.postData() ?? "{}");
		await request.continue({
			postData: JSON.stringify({ ...body, name: "A" }),
		});
		return;
	}
	if (plan === "slow") {
		await new Promise((resolve) => setTimeout(resolve, SLOW_RESPONSE_MS));
	}
	await request.continue();
}

async function openForm() {
	page = await browser.newPage();
	await page.setRequestInterception(true);
	page.on("request", (request) => {
		route(request).catch(() => undefined);
	});
	await page.goto(`${WEB}/login`, { waitUntil: "networkidle0" });
	await page.waitForSelector("#email");
}

async function fill(fields: Partial<typeof valid>) {
	for (const [id, value] of Object.entries(fields)) {
		// biome-ignore lint/performance/noAwaitInLoops: typing must happen field by field.
		await page.$eval(`#${id}`, (input) => {
			(input as HTMLInputElement).focus();
			(input as HTMLInputElement).select();
		});
		await page.keyboard.press("Backspace");
		await page.type(`#${id}`, value);
	}
}

async function submit() {
	// The session check may briefly show a loader (e.g. after reconnecting); wait for the form.
	await page.waitForSelector("button[type=submit]:not([disabled])");
	await page.click("button[type=submit]");
}
const button = () =>
	page.$eval("button[type=submit]", (b) => ({
		disabled: (b as HTMLButtonElement).disabled,
		text: b.textContent,
	}));
const values = () =>
	page.$$eval("form input", (inputs) =>
		inputs.map((input) => (input as HTMLInputElement).value)
	);

async function statusOf(kind: string) {
	const handle = await page.waitForSelector(`[data-status="${kind}"]`, {
		timeout: 10_000,
	});
	return await handle?.evaluate((node) => node.textContent);
}

const usersWith = (email: string) =>
	db.select().from(user).where(eq(user.email, email));

beforeAll(async () => {
	if (!existsSync(CHROME)) {
		throw new Error(`Chrome not found at ${CHROME}; set CHROME_PATH`);
	}
	if (!((await portFree(API_PORT)) && (await portFree(WEB_PORT)))) {
		throw new Error("Ports 3000/3001 are busy: stop `npm run dev` first");
	}
	db = await resetTestDatabase(DATABASE);
	const origin = WEB;
	const auth = createAuth(
		{
			// Test-only value; never used outside this throwaway database.
			BETTER_AUTH_SECRET: "test-secret-for-e2e-tests-only-0123456789abcdef",
			BETTER_AUTH_URL: `http://localhost:${API_PORT}`,
			CORS_ORIGIN: origin,
		},
		db,
		[],
		{ rateLimit: false }
	);
	const app = createApp(
		{ auth, db },
		{ corsOrigin: origin, logRequests: false, rateLimitPerMinute: 10_000 }
	);
	api = serve({ fetch: app.fetch, port: API_PORT });
	web = spawn("npx", ["next", "dev", "--port", String(WEB_PORT)], {
		cwd: WEB_DIR,
		detached: true,
		// Vitest sets NODE_ENV=test; the web app needs its development settings and this API.
		env: {
			...process.env,
			NEXT_PUBLIC_SERVER_URL: `http://localhost:${API_PORT}`,
			NODE_ENV: "development",
		},
		stdio: "ignore",
	});
	await waitFor(`${WEB}/login`, 150_000);
	browser = await puppeteer.launch({ executablePath: CHROME, headless: true });
});

afterAll(async () => {
	await browser?.close();
	if (web?.pid) {
		process.kill(-web.pid, "SIGTERM");
	}
	api?.close();
	await db?.$client.end();
});

describe("subscriber registration form (Chrome → API → PostgreSQL)", () => {
	it("starts idle and shows field errors without calling the server", async () => {
		await openForm();
		expect(await button()).toEqual({ disabled: false, text: "Sign Up" });
		expect(await page.$("[data-status]")).toBeNull();
		await submit();
		await page.waitForSelector("p.text-red-500");
		const errors = await page.$$eval("p.text-red-500", (nodes) =>
			nodes.map((node) => node.textContent)
		);
		expect(errors).toHaveLength(4);
		expect(posts).toBe(0);
	});

	it("shows the server's validation error when the browser checks are bypassed", async () => {
		await fill(valid);
		plan = "invalid-name";
		await submit();
		expect(await statusOf("validation")).toContain("Name must be at least 2");
		expect(await usersWith(valid.email)).toHaveLength(0);
	});

	it("explains a server error and keeps every value for a retry", async () => {
		plan = "server-500";
		await submit();
		expect(await statusOf("server")).toContain("could not complete");
		expect(await button()).toEqual({ disabled: false, text: "Try again" });
		expect(await values()).toEqual([
			valid.name,
			valid.email,
			valid.phone,
			valid.password,
		]);
	});

	it("explains network failures, offline or dropped, and keeps the values", async () => {
		plan = "drop";
		await submit();
		expect(await statusOf("network")).toContain("Could not reach the server");
		const before = posts;
		plan = "pass";
		await page.setOfflineMode(true);
		await submit();
		expect(await statusOf("network")).toContain("Check your connection");
		expect(posts).toBe(before);
		await page.setOfflineMode(false);
		// Reconnecting re-checks the session; let it settle before reading the form.
		await page.waitForNetworkIdle({ idleTime: 500 });
		await page.waitForSelector("button[type=submit]");
		expect(await values()).toEqual([
			valid.name,
			valid.email,
			valid.phone,
			valid.password,
		]);
		expect(await usersWith(valid.email)).toHaveLength(0);
	});

	it("retries once while loading, ignores repeated clicks, and creates exactly one pending subscriber", async () => {
		plan = "slow";
		const before = posts;
		await submit();
		await page.waitForFunction(
			() =>
				document.querySelector("button[type=submit]")?.textContent ===
				"Submitting..."
		);
		expect(await button()).toEqual({ disabled: true, text: "Submitting..." });
		for (let i = 0; i < 5; i += 1) {
			// biome-ignore lint/performance/noAwaitInLoops: deliberate repeated clicks.
			await page.click("button[type=submit]").catch(() => undefined);
			await page.keyboard.press("Enter");
		}
		await page.waitForFunction(() => location.pathname === "/dashboard", {
			timeout: 15_000,
		});
		expect(posts - before).toBe(1);
		const created = await usersWith(valid.email);
		expect(created).toHaveLength(1);
		expect(created[0]).toMatchObject({
			approvalStatus: "pending",
			name: valid.name,
			phone: "+218915550101",
			role: "subscriber",
		});
		const [credential] = await db
			.select({ password: account.password })
			.from(account)
			.where(eq(account.userId, created[0]?.id ?? ""));
		expect(credential?.password).toBeTruthy();
		expect(credential?.password).not.toContain(valid.password);
		plan = "pass";
		await page.close();
	});

	it("never creates a second account when the same details are sent again", async () => {
		await openForm();
		await fill(valid);
		await submit();
		expect(await statusOf("validation")).toContain("already exists");
		expect(await usersWith(valid.email)).toHaveLength(1);
		await page.close();
	});
});
