/// <reference lib="dom" />
/**
 * Day 10 in Chrome (Chrome → Next.js → Hono → PostgreSQL, `workspace360_e2e_test`):
 * login cookie flags as the browser stores them, wrong password, server-side refusal of
 * staff APIs from a signed-in browser, sign-out and revoked sessions.
 * Run: `npm run test:e2e -w server -- day10` (stop `npm run dev` first).
 */
import { user } from "@360workspacenadine/db/schema/auth";
import { eq } from "drizzle-orm";
import type { Page } from "puppeteer-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
	API_PORT,
	freshPage,
	type Stack,
	signIn,
	startStack,
	WEB,
} from "./harness";

const API = `http://localhost:${API_PORT}`;
const PASSWORD = "correct-horse-battery";
const SESSION_COOKIE = "better-auth.session_token";
const ACCOUNTS = {
	admin: { email: "admin.d10@example.test", phone: "+218930001001" },
	member: { email: "member.d10@example.test", phone: "+218930001003" },
	receptionist: { email: "desk.d10@example.test", phone: "+218930001002" },
} as const;
type Role = keyof typeof ACCOUNTS;

let stack: Stack;
const ids: Record<Role, string> = { admin: "", member: "", receptionist: "" };

/** Calls the API from inside the page, with the browser's own cookies. */
const apiStatus = (page: Page, path: string) =>
	page.evaluate(
		async (url) => (await fetch(url, { credentials: "include" })).status,
		`${API}${path}`
	);

const sessionCookie = async (page: Page) =>
	(await page.browserContext().cookies()).find(
		(cookie) => cookie.name === SESSION_COOKIE
	);

beforeAll(async () => {
	stack = await startStack();
	for (const role of Object.keys(ACCOUNTS) as Role[]) {
		const { email, phone } = ACCOUNTS[role];
		// biome-ignore lint/performance/noAwaitInLoops: three accounts, created in order.
		const created = await stack.auth.api.signUpEmail({
			body: { email, name: `Demo ${role}`, password: PASSWORD, phone },
		});
		await stack.db
			.update(user)
			.set({
				approvalStatus: "approved",
				role: role === "member" ? "subscriber" : role,
			})
			.where(eq(user.id, created.user.id));
		ids[role] = created.user.id;
	}
});

afterAll(async () => {
	await stack?.stop();
});

describe("Day 10 in Chrome", () => {
	it("wrong password: stays on the login page with an error and no session cookie", async () => {
		const page = await freshPage(stack.browser);
		const statuses: number[] = [];
		page.on("response", (response) => {
			// Ignore the CORS preflight (OPTIONS → 204).
			if (
				response.url().endsWith("/api/auth/sign-in/email") &&
				response.request().method() === "POST"
			) {
				statuses.push(response.status());
			}
		});
		await page.goto(`${WEB}/login`, { waitUntil: "networkidle0" });
		await page.type("#email", ACCOUNTS.member.email);
		await page.type("#password", "wrong-password-123");
		await page.click("button[type=submit]");
		await page.waitForFunction(
			() =>
				document.body.innerText.includes(
					"The email or password is not correct."
				),
			{ timeout: 20_000 }
		);
		expect(statuses).toEqual([401]);
		expect(new URL(page.url()).pathname).toBe("/login");
		expect(await sessionCookie(page)).toBeUndefined();
		expect(await apiStatus(page, "/api/v1/me")).toBe(401);
		await page.browserContext().close();
	});

	it("login stores an HttpOnly, Secure, SameSite=Lax cookie that scripts cannot read", async () => {
		const page = await freshPage(stack.browser);
		await signIn(page, ACCOUNTS.member.email, PASSWORD);
		const cookie = await sessionCookie(page);
		expect(cookie).toMatchObject({
			httpOnly: true,
			sameSite: "Lax",
			secure: true,
		});
		expect(await page.evaluate(() => document.cookie)).not.toContain(
			SESSION_COOKIE
		);
		expect(await apiStatus(page, "/api/v1/me")).toBe(200);
		await page.browserContext().close();
	});

	it("a signed-in subscriber is refused staff pages and staff APIs (403 from the server)", async () => {
		const page = await freshPage(stack.browser);
		await signIn(page, ACCOUNTS.member.email, PASSWORD);
		await page.goto(`${WEB}/admin/users`, { waitUntil: "networkidle0" });
		await page.waitForFunction(
			() =>
				document.querySelector("[data-state=forbidden]") !== null ||
				!location.pathname.startsWith("/admin"),
			{ timeout: 60_000 }
		);
		// The page is hidden, and the API refuses too, even when called directly.
		for (const path of [
			"/api/v1/admin/users",
			"/api/v1/admin/settings",
			"/api/v1/reception/occupancy",
		]) {
			// biome-ignore lint/performance/noAwaitInLoops: sequential calls from one page.
			expect(await apiStatus(page, path)).toBe(403);
		}
		await page.browserContext().close();
	});

	it("a receptionist is refused admin-only APIs but may use reception APIs", async () => {
		const page = await freshPage(stack.browser);
		await signIn(page, ACCOUNTS.receptionist.email, PASSWORD);
		expect(await apiStatus(page, "/api/v1/reception/occupancy")).toBe(200);
		expect(await apiStatus(page, "/api/v1/admin/settings")).toBe(403);
		expect(await apiStatus(page, "/api/v1/admin/audit")).toBe(403);
		expect(await apiStatus(page, "/api/v1/admin/payments")).toBe(403);
		await page.browserContext().close();
	});

	it("sign-out from the account menu removes the cookie and ends the session on the server", async () => {
		const page = await freshPage(stack.browser);
		await signIn(page, ACCOUNTS.admin.email, PASSWORD);
		const before = await sessionCookie(page);
		expect(before).toBeDefined();
		expect(await apiStatus(page, "/api/v1/admin/users")).toBe(200);
		// The sign-in toast can sit over the menu button: open it from the keyboard.
		await page.focus("[data-testid=account-menu]");
		await page.keyboard.press("Enter");
		await page.waitForSelector("[role=menuitem]");
		await page.evaluate(() => {
			const item = [
				...document.querySelectorAll<HTMLElement>("[role=menuitem]"),
			].find((element) => element.textContent?.trim() === "Sign out");
			item?.click();
		});
		await page.waitForFunction(() => location.pathname === "/login", {
			timeout: 30_000,
		});
		expect(await sessionCookie(page)).toBeUndefined();
		expect(await apiStatus(page, "/api/v1/admin/users")).toBe(401);
		// Replaying the old cookie value outside the browser is refused as well.
		const replay = await fetch(`${API}/api/v1/admin/users`, {
			headers: { Cookie: `${SESSION_COOKIE}=${before?.value}`, Origin: WEB },
		});
		expect(replay.status).toBe(401);
		// Protected pages send the visitor back to the login page.
		await page.goto(`${WEB}/admin`, { waitUntil: "networkidle0" });
		await page.waitForFunction(() => location.pathname === "/login", {
			timeout: 60_000,
		});
		await page.browserContext().close();
	});

	it("a revoked session is refused (401) and the browser returns to login", async () => {
		const page = await freshPage(stack.browser);
		await signIn(page, ACCOUNTS.receptionist.email, PASSWORD);
		expect(await apiStatus(page, "/api/v1/reception/occupancy")).toBe(200);
		// The admin revokes every session of the receptionist through the real HTTP API.
		const adminLogin = await fetch(`${API}/api/auth/sign-in/email`, {
			body: JSON.stringify({ email: ACCOUNTS.admin.email, password: PASSWORD }),
			headers: { "Content-Type": "application/json", Origin: WEB },
			method: "POST",
		});
		const adminCookie = adminLogin.headers
			.getSetCookie()
			.map((cookie) => cookie.split(";")[0])
			.join("; ");
		const revoke = await fetch(`${API}/api/auth/admin/revoke-user-sessions`, {
			body: JSON.stringify({ userId: ids.receptionist }),
			headers: {
				"Content-Type": "application/json",
				Cookie: adminCookie,
				Origin: WEB,
			},
			method: "POST",
		});
		expect(revoke.status).toBe(200);
		expect(await apiStatus(page, "/api/v1/reception/occupancy")).toBe(401);
		await page.goto(`${WEB}/reception`, { waitUntil: "networkidle0" });
		await page.waitForFunction(() => location.pathname === "/login", {
			timeout: 60_000,
		});
		await page.browserContext().close();
	});

	it("pages carry the security headers and no X-Powered-By", async () => {
		const page = await freshPage(stack.browser);
		const response = await page.goto(`${WEB}/login`, {
			waitUntil: "networkidle0",
		});
		const headers = response?.headers() ?? {};
		expect(headers["x-frame-options"]).toBe("DENY");
		expect(headers["content-security-policy"]).toContain(
			"frame-ancestors 'none'"
		);
		expect(headers["x-content-type-options"]).toBe("nosniff");
		expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
		expect(headers["permissions-policy"]).toContain("camera=(self)");
		expect(headers["x-powered-by"]).toBeUndefined();
		await page.browserContext().close();
	});
});
