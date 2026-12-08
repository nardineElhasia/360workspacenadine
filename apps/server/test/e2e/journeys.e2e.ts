/// <reference lib="dom" />
/**
 * Role journeys end to end (Chrome → Next.js → Hono → PostgreSQL), on the throwaway
 * `workspace360_e2e_test` database:
 * - every screen of every role renders real data in Arabic (RTL) and English without
 *   errors, and fits a 390 px phone without sideways scrolling;
 * - pages outside a role are refused;
 * - admin approves a registration, the member books a desk, reception records entry
 *   and exit, and the database reflects each step.
 * Run: `npm run test:e2e -w server` (stop `npm run dev` first).
 */

import { visits } from "@360workspacenadine/db/schema/access";
import { user } from "@360workspacenadine/db/schema/auth";
import { bookings } from "@360workspacenadine/db/schema/bookings";
import { systemSettings } from "@360workspacenadine/db/schema/system";
import { and, eq, isNull, sql } from "drizzle-orm";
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
const PHONE_WIDTH = 390;

const ACCOUNTS = {
	admin: { email: "admin.e2e@example.test", phone: "+218930000101" },
	member: { email: "member.e2e@example.test", phone: "+218930000103" },
	receptionist: { email: "desk.e2e@example.test", phone: "+218930000102" },
} as const;

type Role = keyof typeof ACCOUNTS;

const PAGES: Record<Role, string[]> = {
	admin: [
		"/admin",
		"/admin/users",
		"/admin/staff",
		"/admin/plans",
		"/admin/subscriptions",
		"/admin/spaces",
		"/admin/pricing",
		"/admin/attendance",
		"/admin/devices",
		"/admin/payments",
		"/admin/reports",
		"/admin/settings",
		"/admin/audit",
		"/reception",
		"/reception/occupancy",
		"/reception/bookings",
		"/reception/people",
		"/reception/charges",
		"/reception/corrections",
		"/reception/offline",
		"/notifications",
		"/profile",
	],
	member: [
		"/home",
		"/subscriptions",
		"/bookings",
		"/qr",
		"/attendance",
		"/charges",
		"/notifications",
		"/profile",
	],
	receptionist: [
		"/reception",
		"/reception/occupancy",
		"/reception/bookings",
		"/reception/people",
		"/reception/charges",
		"/reception/corrections",
		"/reception/offline",
		"/admin/subscriptions",
		"/admin/attendance",
		"/admin/payments",
		"/notifications",
		"/profile",
	],
};

let stack: Stack;
let adminCookie = "";
const ids: Record<Role, string> = { admin: "", member: "", receptionist: "" };

async function api<T>(
	path: string,
	method = "GET",
	body?: unknown
): Promise<T> {
	const response = await fetch(`${API}/api/v1${path}`, {
		body: body === undefined ? undefined : JSON.stringify(body),
		headers: {
			"Content-Type": "application/json",
			Cookie: adminCookie,
			Origin: WEB,
		},
		method,
	});
	if (!response.ok) {
		throw new Error(
			`${method} ${path}: ${response.status} ${await response.text()}`
		);
	}
	return (await response.json()) as T;
}

async function createAccount(role: Role, approved: boolean) {
	const { email, phone } = ACCOUNTS[role];
	const created = await stack.auth.api.signUpEmail({
		body: { email, name: `Demo ${role}`, password: PASSWORD, phone },
	});
	await stack.db
		.update(user)
		.set({
			approvalStatus: approved ? "approved" : "pending",
			role: role === "member" ? "subscriber" : role,
		})
		.where(eq(user.id, created.user.id));
	ids[role] = created.user.id;
}

/** Collects page errors and failed API calls while a page is open. */
const inFlight = new Map<Page, Map<unknown, string>>();

function watch(page: Page) {
	const problems: string[] = [];
	const open = new Map<unknown, string>();
	inFlight.set(page, open);
	page.on("request", (request) => open.set(request, request.url()));
	page.on("requestfinished", (request) => open.delete(request));
	page.on("requestfailed", (request) => open.delete(request));
	page.on("pageerror", (error) => problems.push(`pageerror: ${String(error)}`));
	page.on("console", (message) => {
		if (message.type() === "error") {
			problems.push(`console: ${message.text()}`);
		}
	});
	page.on("response", (response) => {
		if (response.url().startsWith(API) && response.status() >= 500) {
			problems.push(`${response.status()} ${response.url()}`);
		}
	});
	return problems;
}

/** Waits until the page's own data has loaded (no loading placeholders, network quiet). */
async function settle(page: Page) {
	await page.waitForSelector("main h1", { timeout: 120_000 });
	await page.waitForNetworkIdle({
		concurrency: 2,
		idleTime: 500,
		timeout: 60_000,
	});
	await page.waitForFunction(
		() => !document.querySelector('[data-state="loading"]'),
		{ timeout: 20_000 }
	);
}

async function openAs(role: Role, locale: "ar" | "en", width = 1280) {
	const page = await freshPage(stack.browser, locale);
	await page.setViewport({ height: 900, width });
	const problems = watch(page);
	await signIn(page, ACCOUNTS[role].email, PASSWORD);
	return { page, problems };
}

beforeAll(async () => {
	stack = await startStack();
	// Business hours wide open so the journey runs at any time of day.
	await stack.db
		.insert(systemSettings)
		.values([{ key: "openingHours", value: { end: "23:59", start: "00:00" } }])
		.onConflictDoUpdate({
			set: { value: sql`excluded.value` },
			target: systemSettings.key,
		});
	await createAccount("admin", true);
	await createAccount("receptionist", true);
	await createAccount("member", false);
	const signedIn = await fetch(`${API}/api/auth/sign-in/email`, {
		body: JSON.stringify({ email: ACCOUNTS.admin.email, password: PASSWORD }),
		headers: { "Content-Type": "application/json", Origin: WEB },
		method: "POST",
	});
	adminCookie = signedIn.headers
		.getSetCookie()
		.map((cookie) => cookie.split(";")[0])
		.join("; ");

	// The receptionist's money screens need the admin's grant (without it they are refused).
	await api(`/admin/staff/${ids.receptionist}/permissions/payment.read`, "PUT");
	// Reference data through the real admin API (prices are test values, not business data).
	const site = await api<{ id: string }>("/admin/devices/locations", "POST", {
		code: "HQ",
		kind: "site",
		nameAr: "المقر",
		nameEn: "HQ",
	});
	await api("/admin/devices/access-points", "POST", {
		code: "DESK",
		kind: "reception_scanner",
		locationId: site.id,
		mode: "bidirectional",
		nameAr: "الاستقبال",
		nameEn: "Reception",
	});
	await api("/admin/plans", "POST", {
		billingUnit: "month",
		code: "e2e-monthly",
		credits: [{ amount: 20, creditType: "printing_pages" }],
		durationDays: 30,
		nameAr: "شهري",
		nameEn: "Monthly",
		priceDirham: 100_000,
	});
	const type = await api<{ id: string }>("/admin/spaces/types", "POST", {
		bookingMode: "daily",
		code: "open-desk",
		nameAr: "مكتب مفتوح",
		nameEn: "Open desk",
	});
	await api("/admin/spaces", "POST", {
		capacity: 10,
		code: "DESK-A",
		locationId: site.id,
		nameAr: "المكاتب أ",
		nameEn: "Desks A",
		spaceTypeId: type.id,
	});
}, 240_000);

afterAll(async () => {
	await stack?.stop();
});

describe("cross-role journey", () => {
	it("admin approves the pending registration in the interface", async () => {
		const { page, problems } = await openAs("admin", "en");
		await page.goto(`${WEB}/admin/users`, { waitUntil: "networkidle0" });
		const row = `tr[data-user="${ACCOUNTS.member.email}"]`;
		await page.waitForSelector(row);
		await page.locator(`${row} button::-p-text(Approve)`).click();
		await page.locator("button::-p-text(Confirm)").click();
		await page.waitForFunction(
			(selector) => !document.querySelector(selector),
			{},
			row
		);
		const [member] = await stack.db
			.select({ approvalStatus: user.approvalStatus })
			.from(user)
			.where(eq(user.id, ids.member));
		expect(member?.approvalStatus).toBe("approved");
		expect(problems).toEqual([]);
		await page.close();
	});

	it("member with a paid subscription books a desk for tomorrow", async () => {
		const {
			items: [plan],
		} = await api<{ items: { id: string }[] }>("/plans");
		const subscription = await api<{ id: string }>(
			"/admin/subscriptions",
			"POST",
			{ planId: plan?.id, userId: ids.member }
		);
		await api(`/admin/subscriptions/${subscription.id}/payments`, "POST", {
			amountDirham: 100_000,
			method: "cash",
		});

		const { page, problems } = await openAs("member", "en");
		expect(new URL(page.url()).pathname).toBe("/home");
		await page.waitForSelector('[data-testid="current-subscription"]');
		await page.goto(`${WEB}/bookings`, { waitUntil: "networkidle0" });
		// Today's day has started (self-service refuses it); book tomorrow.
		const tomorrow = new Intl.DateTimeFormat("en-CA", {
			timeZone: "Africa/Tripoli",
		}).format(new Date(Date.now() + 86_400_000));
		await page.$eval(
			'[data-testid="booking-date"]',
			(input, value) => {
				const setter = Object.getOwnPropertyDescriptor(
					HTMLInputElement.prototype,
					"value"
				)?.set;
				setter?.call(input, value);
				input.dispatchEvent(new Event("input", { bubbles: true }));
			},
			tomorrow
		);
		await page.waitForNetworkIdle({ idleTime: 500 });
		await page.locator('[data-space="DESK-A"] button:not([disabled])').click();
		await page.locator('[data-testid="confirm-booking"]').click();
		await page.waitForFunction(
			() =>
				!document.querySelector('[data-testid="confirm-booking"]') ||
				document.querySelector("[data-sonner-toast][data-type=error]"),
			{ timeout: 15_000 }
		);
		const toastError = await page.evaluate(
			() =>
				document.querySelector("[data-sonner-toast][data-type=error]")
					?.textContent ?? null
		);
		expect(toastError).toBeNull();
		const booked = await stack.db
			.select({ status: bookings.status })
			.from(bookings)
			.where(eq(bookings.userId, ids.member));
		expect(booked).toEqual([{ status: "confirmed" }]);
		expect(problems).toEqual([]);
		await page.close();
	});

	it("reception records the member's entry and exit at the desk", async () => {
		const { page, problems } = await openAs("receptionist", "en");
		// Staff land on their own area (redirect from /home).
		await page.waitForFunction(() => location.pathname === "/reception");
		const pick = async () => {
			await page.type('[data-testid="person-search"]', "Demo member");
			await page.locator('[data-person="Demo member"]').click();
		};
		await pick();
		await page.locator('[data-testid="manual-entry"]').click();
		await page.waitForFunction(
			() => document.body.innerText.includes("Entry recorded"),
			{ timeout: 15_000 }
		);
		const open = await stack.db
			.select({ id: visits.id })
			.from(visits)
			.where(and(eq(visits.userId, ids.member), isNull(visits.checkedOutAt)));
		expect(open).toHaveLength(1);

		await pick();
		await page.locator('[data-testid="manual-exit"]').click();
		await page.waitForFunction(
			() => document.body.innerText.includes("Exit recorded"),
			{ timeout: 15_000 }
		);
		const stillOpen = await stack.db
			.select({ id: visits.id })
			.from(visits)
			.where(and(eq(visits.userId, ids.member), isNull(visits.checkedOutAt)));
		expect(stillOpen).toHaveLength(0);
		expect(problems).toEqual([]);
		await page.close();
	});
});

describe("every screen renders for its role", () => {
	for (const role of ["member", "receptionist", "admin"] as const) {
		it(`${role}: all pages in English (desktop) and Arabic RTL (phone)`, async () => {
			const runs = [
				{ locale: "en" as const, width: 1280 },
				{ locale: "ar" as const, width: PHONE_WIDTH },
			];
			for (const run of runs) {
				// biome-ignore lint/performance/noAwaitInLoops: one browser session per language.
				const { page, problems } = await openAs(role, run.locale, run.width);
				for (const path of PAGES[role]) {
					// biome-ignore lint/performance/noAwaitInLoops: pages are visited one after another.
					await page
						.goto(`${WEB}${path}`, { waitUntil: "load" })
						.then(() => settle(page))
						.catch((error: unknown) => {
							throw new Error(
								`${role} ${run.locale} ${path}: ${String(error)} in flight: ${JSON.stringify([...(inFlight.get(page)?.values() ?? [])])}`
							);
						});
					const state = await page.evaluate(() => ({
						dir: document.documentElement.dir,
						error: Boolean(document.querySelector('[data-state="error"]')),
						forbidden: Boolean(
							document.querySelector('[data-state="forbidden"]')
						),
						heading: document.querySelector("main h1")?.textContent ?? "",
						overflow:
							document.documentElement.scrollWidth -
							document.documentElement.clientWidth,
					}));
					expect({ path, ...state }).toMatchObject({
						dir: run.locale === "ar" ? "rtl" : "ltr",
						error: false,
						forbidden: false,
						path,
					});
					expect(state.heading, path).not.toBe("");
					expect(
						state.overflow,
						`${path} scrolls sideways`
					).toBeLessThanOrEqual(1);
				}
				expect(problems, `${role} ${run.locale}`).toEqual([]);
				await page.close();
			}
		}, 900_000);
	}
});

describe("pages outside a role are refused", () => {
	it("member cannot open reception or admin screens; receptionist cannot open admin-only ones", async () => {
		const cases: [Role, string[]][] = [
			["member", ["/reception", "/admin", "/admin/users"]],
			[
				"receptionist",
				["/admin", "/admin/users", "/admin/settings", "/admin/audit"],
			],
		];
		for (const [role, paths] of cases) {
			// biome-ignore lint/performance/noAwaitInLoops: one session per role.
			const { page } = await openAs(role, "en");
			for (const path of paths) {
				// biome-ignore lint/performance/noAwaitInLoops: pages are visited one after another.
				await page.goto(`${WEB}${path}`, { waitUntil: "networkidle0" });
				await page.waitForSelector('[data-state="forbidden"]', {
					timeout: 15_000,
				});
			}
			await page.close();
		}
	}, 120_000);

	it("switches language and direction from the header", async () => {
		const { page } = await openAs("member", "ar");
		expect(await page.evaluate(() => document.documentElement.dir)).toBe("rtl");
		await page.locator('[data-testid="language-toggle"]').click();
		await page.waitForFunction(() => document.documentElement.dir === "ltr");
		expect(await page.evaluate(() => document.documentElement.lang)).toBe("en");
		await page.close();
	});
});
