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

import {
	accessEvents,
	subscriberDevices,
	visits,
} from "@360workspacenadine/db/schema/access";
import { attendanceCorrections } from "@360workspacenadine/db/schema/attendance";
import { user } from "@360workspacenadine/db/schema/auth";
import {
	chargeAdjustments,
	charges,
	creditLedger,
	guestRates,
	payments,
	subscriptions,
} from "@360workspacenadine/db/schema/billing";
import {
	bookings,
	type OvertimeTerms,
} from "@360workspacenadine/db/schema/bookings";
import {
	plans,
	spaces,
	spaceTypes,
} from "@360workspacenadine/db/schema/catalog";
import { locations } from "@360workspacenadine/db/schema/locations";
import { overtimeSessions } from "@360workspacenadine/db/schema/overtime";
import { systemSettings } from "@360workspacenadine/db/schema/system";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { Page } from "puppeteer-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { startOvertime, watchOvertime } from "../../src/jobs/handlers";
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
const PAST_END = /Minutes past the end: (\d+) min/;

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

	it("booking form shows Zod field errors and the server's 409 in place", async () => {
		const { page, problems } = await openAs("member", "en");
		await page.goto(`${WEB}/bookings`, { waitUntil: "networkidle0" });
		const setDate = (value: string) =>
			page.$eval(
				'[data-testid="booking-date"]',
				(input, next) => {
					const setter = Object.getOwnPropertyDescriptor(
						HTMLInputElement.prototype,
						"value"
					)?.set;
					setter?.call(input, next);
					input.dispatchEvent(new Event("input", { bubbles: true }));
				},
				value
			);
		const day = (offset: number) =>
			new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Tripoli" }).format(
				new Date(Date.now() + offset * 86_400_000)
			);
		const availabilityRequests: string[] = [];
		page.on("request", (request) => {
			if (request.url().includes("/spaces/availability")) {
				availabilityRequests.push(request.url());
			}
		});
		// Past date: field error, marked invalid, and no request to the server.
		await setDate(day(-1));
		const pastError = await page.waitForSelector("[data-field-error]");
		expect(await pastError?.evaluate((node) => node.textContent)).toContain(
			"has passed"
		);
		expect(
			await page.$eval('[data-testid="booking-date"]', (input) =>
				input.getAttribute("aria-invalid")
			)
		).toBe("true");
		// Beyond the booking window (14 days by default).
		await setDate(day(40));
		await page.waitForFunction(() =>
			document
				.querySelector("[data-field-error]")
				?.textContent?.includes("latest date")
		);
		expect(availabilityRequests.filter((url) => url.includes(day(-1)))).toEqual(
			[]
		);
		expect(availabilityRequests.filter((url) => url.includes(day(40)))).toEqual(
			[]
		);

		// A second desk the same day: the server refuses with 409, shown in the dialog.
		await setDate(day(1));
		await page.waitForNetworkIdle({ idleTime: 500 });
		expect(await page.$("[data-field-error]")).toBeNull();
		const responses: number[] = [];
		page.on("response", (response) => {
			if (
				response.request().method() === "POST" &&
				new URL(response.url()).pathname === "/api/v1/bookings"
			) {
				responses.push(response.status());
			}
		});
		await page.locator('[data-space="DESK-A"] button:not([disabled])').click();
		await page.locator('[data-testid="confirm-booking"]').click();
		const inline = await page.waitForSelector('[data-testid="booking-error"]');
		expect(await inline?.evaluate((node) => node.textContent)).toContain(
			"overlaps"
		);
		expect(responses).toEqual([409]);
		const rows = await stack.db
			.select({ status: bookings.status })
			.from(bookings)
			.where(eq(bookings.userId, ids.member));
		expect(rows).toEqual([{ status: "confirmed" }]);
		// The refused request is an expected 409, not a page error.
		expect(problems.filter((problem) => !problem.includes("409"))).toEqual([]);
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

	it("member reschedules the desk to another day, then cancels it", async () => {
		const { page, problems } = await openAs("member", "en");
		await page.goto(`${WEB}/bookings`, { waitUntil: "networkidle0" });
		const inTwoDays = new Intl.DateTimeFormat("en-CA", {
			timeZone: "Africa/Tripoli",
		}).format(new Date(Date.now() + 2 * 86_400_000));
		await page
			.locator('[data-testid="my-bookings"] button::-p-text(Reschedule)')
			.click();
		await page.$eval(
			'[role="dialog"] input[name="date"]',
			(input, value) => {
				const setter = Object.getOwnPropertyDescriptor(
					HTMLInputElement.prototype,
					"value"
				)?.set;
				setter?.call(input, value);
				input.dispatchEvent(new Event("input", { bubbles: true }));
			},
			inTwoDays
		);
		await page.click('[role="dialog"] button[type="submit"]');
		await page.waitForFunction(
			() => !document.querySelector('[role="dialog"]'),
			{
				timeout: 15_000,
			}
		);
		const moved = await stack.db
			.select({
				rescheduledFromId: bookings.rescheduledFromId,
				status: bookings.status,
			})
			.from(bookings)
			.where(eq(bookings.userId, ids.member));
		expect(moved.filter((row) => row.status === "confirmed")).toHaveLength(1);
		expect(
			moved.find((row) => row.status === "confirmed")?.rescheduledFromId
		).toBeTruthy();

		await page.waitForNetworkIdle({ idleTime: 500 });
		await page
			.locator('[data-testid="my-bookings"] button::-p-text(Cancel)')
			.click();
		await page.locator('[role="alertdialog"] button::-p-text(Confirm)').click();
		await page.waitForFunction(
			() => {
				const list = document.querySelector('[data-testid="my-bookings"]');
				return !list?.textContent?.includes("Reschedule");
			},
			{ timeout: 15_000 }
		);
		const after = await stack.db
			.select({ status: bookings.status })
			.from(bookings)
			.where(eq(bookings.userId, ids.member));
		expect(after.filter((row) => row.status === "confirmed")).toHaveLength(0);
		expect(problems).toEqual([]);
		await page.close();
	});
});

describe("QR access chain in Chrome (reception scanner simulator, not hardware)", () => {
	let deviceKey = "";
	const tokens: string[] = [];
	/** The member's phone: the device key lives in this browser profile, as on a real phone. */
	let phone: Awaited<ReturnType<typeof openAs>> | undefined;
	/** Asks the phone for a new signed token and returns it. */
	const nextToken = async () => {
		const count = tokens.length;
		await phone?.page.locator("button::-p-text(Refresh now)").click();
		for (let tries = 0; tries < 50 && tokens.length === count; tries += 1) {
			// biome-ignore lint/performance/noAwaitInLoops: polling for the phone's response.
			await new Promise((resolve) => setTimeout(resolve, 100));
		}
		const token = tokens.at(-1);
		if (!token || tokens.length === count) {
			throw new Error("The phone did not receive a new token");
		}
		return token;
	};

	const openVisits = () =>
		stack.db
			.select({ id: visits.id })
			.from(visits)
			.where(and(eq(visits.userId, ids.member), isNull(visits.checkedOutAt)));
	const lastEvent = async () => {
		const [event] = await stack.db
			.select({
				denyReason: accessEvents.denyReason,
				direction: accessEvents.direction,
				result: accessEvents.result,
			})
			.from(accessEvents)
			.where(eq(accessEvents.userId, ids.member))
			.orderBy(sql`${accessEvents.id} desc`)
			.limit(1);
		return event;
	};

	it("admin creates a reception scanner and sees its key once", async () => {
		const { page, problems } = await openAs("admin", "en");
		await page.goto(`${WEB}/admin/devices`, { waitUntil: "networkidle0" });
		await page.locator("button::-p-text(New device)").click();
		await page.type(
			'[role="dialog"] input[name="name"]',
			"Desk scanner (simulator)"
		);
		await page.select(
			'[role="dialog"] select[name="kind"]',
			"reception_scanner"
		);
		const point = await page.$eval(
			'[role="dialog"] select[name="accessPointId"]',
			(select) =>
				[...(select as HTMLSelectElement).options].find(
					(option) => option.value
				)?.value ?? ""
		);
		await page.select('[role="dialog"] select[name="accessPointId"]', point);
		await page.click('[role="dialog"] button[type="submit"]');
		const key = await page.waitForSelector('[data-testid="device-key"]');
		deviceKey = (await key?.evaluate((node) => node.textContent ?? "")) ?? "";
		expect(deviceKey.length).toBeGreaterThan(20);
		expect(problems).toEqual([]);
		await page.close();
	});

	it("member registers this phone; admin approves it; the phone shows a QR", async () => {
		const member = await openAs("member", "en");
		await member.page.goto(`${WEB}/qr`, { waitUntil: "networkidle0" });
		await member.page.click(
			'[data-testid="enroll-form"] button[type="submit"]'
		);
		await member.page.waitForSelector('[data-testid="device-pending"]');
		const [pending] = await stack.db
			.select({ status: subscriberDevices.status })
			.from(subscriberDevices)
			.where(eq(subscriberDevices.userId, ids.member));
		expect(pending?.status).toBe("pending");

		const admin = await openAs("admin", "en");
		await admin.page.goto(`${WEB}/admin/devices`, {
			waitUntil: "networkidle0",
		});
		await admin.page.locator("td button::-p-text(Approve)").click();
		await admin.page.click('[role="dialog"] button[type="submit"]');
		await admin.page.waitForFunction(
			() => !document.querySelector('[role="dialog"]')
		);
		const [approved] = await stack.db
			.select({ status: subscriberDevices.status })
			.from(subscriberDevices)
			.where(eq(subscriberDevices.userId, ids.member));
		expect(approved?.status).toBe("active");
		expect(admin.problems).toEqual([]);
		await admin.page.close();

		// The member's screen notices the approval and asks the server for signed tokens.
		member.page.on("response", async (response) => {
			if (
				response.request().method() === "POST" &&
				new URL(response.url()).pathname === "/api/v1/access/qr" &&
				response.ok()
			) {
				tokens.push(((await response.json()) as { token: string }).token);
			}
		});
		await member.page.reload({ waitUntil: "networkidle0" });
		await member.page.waitForSelector('[data-testid="qr-canvas"]', {
			timeout: 30_000,
		});
		expect(tokens.length).toBeGreaterThan(0);
		expect(member.problems).toEqual([]);
		phone = member;
	});

	it("reception scans entry, refuses the same token again, then an expired one, then scans exit", async () => {
		const { page, problems } = await openAs("receptionist", "en");
		await page.waitForFunction(() => location.pathname === "/reception");
		await page.type('input[name="deviceKey"]', deviceKey);
		await page.locator("button::-p-text(Save key)").click();
		await page.waitForSelector('[data-testid="scan-token"]:not([disabled])');
		const scan = async (token: string, direction: "entry" | "exit") => {
			await page.select("#scan-direction", direction);
			const before = await page.$$eval(
				'[data-testid="scan-results"] li',
				(items) => items.length
			);
			await page.type('[data-testid="scan-token"]', token);
			await page.locator("button::-p-text(Check)").click();
			await page.waitForFunction(
				(count) =>
					document.querySelectorAll('[data-testid="scan-results"] li').length >
						count ||
					document.querySelector("[data-sonner-toast][data-type=error]"),
				{ timeout: 15_000 },
				before
			);
			const toastError = await page.evaluate(
				() =>
					document.querySelector("[data-sonner-toast][data-type=error]")
						?.textContent ?? null
			);
			expect(toastError).toBeNull();
		};
		const first = tokens.at(-1) ?? "";
		// A two-way desk scanner needs the direction: the screen says so at the field.
		await page.type('[data-testid="scan-token"]', first);
		await page.locator("button::-p-text(Check)").click();
		const needsDirection = await page.waitForSelector("[data-field-error]");
		expect(
			await needsDirection?.evaluate((node) => node.textContent)
		).toContain("choose Entry or Exit");
		await page.$eval('[data-testid="scan-token"]', (input) => {
			(input as HTMLInputElement).select();
		});
		await page.keyboard.press("Backspace");
		await page.evaluate(() => {
			for (const node of document.querySelectorAll("[data-sonner-toast]")) {
				node.remove();
			}
		});
		await scan(first, "entry");
		expect(await lastEvent()).toMatchObject({
			direction: "entry",
			result: "granted",
		});
		expect(await openVisits()).toHaveLength(1);

		// Occupancy screen shows the member inside (data shared across roles).
		await page.goto(`${WEB}/reception/occupancy`, {
			waitUntil: "networkidle0",
		});
		const inside = await page.waitForSelector('[data-testid="inside-list"]');
		expect(await inside?.evaluate((node) => node.textContent)).toContain(
			"Demo member"
		);
		await page.goto(`${WEB}/reception`, { waitUntil: "networkidle0" });
		await page.waitForSelector('[data-testid="scan-token"]:not([disabled])');

		// Single use: the same token is refused.
		await scan(first, "entry");
		expect(await lastEvent()).toMatchObject({
			denyReason: "token_used",
			result: "denied",
		});
		expect(await openVisits()).toHaveLength(1);

		// Expired: an unused token from the phone, presented after its lifetime (30 s).
		const unused = await nextToken();
		await new Promise((resolve) => setTimeout(resolve, 32_000));
		await scan(unused, "entry");
		expect(await lastEvent()).toMatchObject({
			denyReason: "token_expired",
			result: "denied",
		});

		// Exit with a fresh token closes the visit.
		await scan(await nextToken(), "exit");
		expect(await lastEvent()).toMatchObject({
			direction: "exit",
			result: "granted",
		});
		expect(await openVisits()).toHaveLength(0);
		// The direction refusal above is an expected 400.
		expect(problems.filter((problem) => !problem.includes("400"))).toEqual([]);
		await page.close();
		expect(phone?.problems).toEqual([]);
		await phone?.page.close();
	}, 180_000);

	it("reception keeps working offline: entry and exit are queued, then synced once", async () => {
		const { page, problems } = await openAs("receptionist", "en");
		await page.waitForFunction(() => location.pathname === "/reception");
		await page.type('input[name="deviceKey"]', deviceKey);
		await page.locator("button::-p-text(Save key)").click();
		await page.waitForSelector('[data-testid="scan-token"]:not([disabled])');
		const visitsBefore = await stack.db
			.select({ id: visits.id })
			.from(visits)
			.where(eq(visits.userId, ids.member));
		const pick = async () => {
			await page.$eval('[data-testid="person-search"]', (input) => {
				(input as HTMLInputElement).select();
			});
			await page.keyboard.press("Backspace");
			await page.type('[data-testid="person-search"]', "Demo member");
			await page.locator('[data-person="Demo member"]').click();
		};
		await pick();
		await page.setOfflineMode(true);
		await page.locator('[data-testid="manual-entry"]').click();
		await page.waitForFunction(() =>
			document
				.querySelector('[data-testid="queued-count"]')
				?.textContent?.includes("1")
		);
		// The member search still answers from this session's cache while offline.
		await pick();
		await page.locator('[data-testid="manual-exit"]').click();
		await page.waitForFunction(() =>
			document
				.querySelector('[data-testid="queued-count"]')
				?.textContent?.includes("2")
		);
		// Nothing reached the server yet.
		expect(
			await stack.db
				.select({ id: visits.id })
				.from(visits)
				.where(eq(visits.userId, ids.member))
		).toHaveLength(visitsBefore.length);

		await page.setOfflineMode(false);
		await page.waitForFunction(
			() => !document.querySelector('[data-testid="queued-count"]'),
			{ timeout: 30_000 }
		);
		const after = await stack.db
			.select({ checkedOutAt: visits.checkedOutAt, id: visits.id })
			.from(visits)
			.where(eq(visits.userId, ids.member));
		expect(after).toHaveLength(visitsBefore.length + 1);
		expect(after.every((visit) => visit.checkedOutAt !== null)).toBe(true);

		// Syncing again sends nothing new: no second visit.
		await page.goto(`${WEB}/reception/offline`, { waitUntil: "networkidle0" });
		expect(
			await page.$eval(
				'[data-testid="sync-now"]',
				(button) => (button as HTMLButtonElement).disabled
			)
		).toBe(true);
		expect(
			await stack.db
				.select({ id: visits.id })
				.from(visits)
				.where(eq(visits.userId, ids.member))
		).toHaveLength(visitsBefore.length + 1);
		// Requests refused while the browser was offline are expected.
		expect(
			problems.filter(
				(problem) => !problem.includes("ERR_INTERNET_DISCONNECTED")
			)
		).toEqual([]);
		await page.close();
	}, 120_000);
});

describe("admin catalog from the interface", () => {
	it("creates a space type, a space, a plan and a guest tariff; the member sees the new type", async () => {
		const { page, problems } = await openAs("admin", "en");
		const fill = async (values: Record<string, string>) => {
			for (const [name, value] of Object.entries(values)) {
				const selector = `[role="dialog"] [name="${name}"]`;
				// biome-ignore lint/performance/noAwaitInLoops: fields are filled in order.
				const tag = await page.$eval(selector, (node) => node.tagName);
				if (tag === "SELECT") {
					await page.select(selector, value);
				} else {
					await page.$eval(selector, (node) => {
						(node as HTMLInputElement).value = "";
					});
					await page.type(selector, value);
				}
			}
			await page.click('[role="dialog"] button[type="submit"]');
			await page.waitForFunction(
				() => !document.querySelector('[role="dialog"]'),
				{
					timeout: 15_000,
				}
			);
		};

		await page.goto(`${WEB}/admin/spaces`, { waitUntil: "networkidle0" });
		await page.locator("button::-p-text(New type)").click();
		await fill({
			bookingMode: "slot",
			code: "meeting-room",
			nameAr: "قاعة اجتماعات",
			nameEn: "Meeting room",
			slotMinutes: "30",
		});
		const [type] = await stack.db
			.select({ id: spaceTypes.id })
			.from(spaceTypes)
			.where(eq(spaceTypes.code, "meeting-room"));
		expect(type).toBeDefined();
		await page.locator("button::-p-text(New space)").click();
		await fill({
			capacity: "6",
			code: "ROOM-1",
			nameAr: "القاعة ١",
			nameEn: "Room 1",
			spaceTypeId: type?.id ?? "",
		});
		const [room] = await stack.db
			.select({ capacity: spaces.capacity })
			.from(spaces)
			.where(eq(spaces.code, "ROOM-1"));
		expect(room?.capacity).toBe(6);

		await page.goto(`${WEB}/admin/plans`, { waitUntil: "networkidle0" });
		await page.locator("button::-p-text(New plan)").click();
		await fill({
			billingUnit: "day",
			code: "day-pass-plan",
			durationDays: "1",
			nameAr: "يومي",
			nameEn: "Daily",
			price: "15.5",
		});
		const [plan] = await stack.db
			.select({ priceDirham: plans.priceDirham })
			.from(plans)
			.where(eq(plans.code, "day-pass-plan"));
		// 15.5 LYD typed in the form is stored as integer dirhams.
		expect(plan?.priceDirham).toBe(15_500);

		await page.goto(`${WEB}/admin/pricing`, { waitUntil: "networkidle0" });
		await page.locator("button::-p-text(Publish tariff)").click();
		await fill({ kind: "day_pass", price: "20", scope: `type:${type?.id}` });
		const rates = await stack.db
			.select({ priceDirham: guestRates.priceDirham })
			.from(guestRates)
			.where(eq(guestRates.spaceTypeId, type?.id ?? ""));
		expect(rates).toEqual([{ priceDirham: 20_000 }]);
		expect(problems).toEqual([]);
		await page.close();

		// Another role sees the new data on its next load.
		const member = await openAs("member", "en");
		await member.page.goto(`${WEB}/bookings`, { waitUntil: "networkidle0" });
		const options = await member.page.$$eval(
			'[data-testid="space-type"] option',
			(nodes) => nodes.map((node) => node.textContent)
		);
		expect(options).toContain("Meeting room");
		expect(member.problems).toEqual([]);
		await member.page.close();
	});
});

describe("staff permissions apply on the next request", () => {
	it("admin revokes then grants payment.read; the receptionist's screen follows at once", async () => {
		const admin = await openAs("admin", "en");
		const desk = await openAs("receptionist", "en");
		await admin.page.goto(`${WEB}/admin/staff`, { waitUntil: "networkidle0" });
		await admin.page
			.locator(
				`tr[data-staff="${ACCOUNTS.receptionist.email}"] button::-p-text(Manage permissions)`
			)
			.click();
		const box = '[role="dialog"] input[data-permission="payment.read"]';
		const toggle = async (checked: boolean) => {
			await admin.page.waitForSelector(
				`${box}${checked ? ":not(:checked)" : ":checked"}`
			);
			await admin.page.click(box);
			await admin.page.waitForSelector(
				`${box}${checked ? ":checked" : ":not(:checked)"}`
			);
			await admin.page.waitForNetworkIdle({ idleTime: 300 });
		};
		const chargesState = async () => {
			await desk.page.goto(`${WEB}/reception/charges`, {
				waitUntil: "networkidle0",
			});
			await desk.page.waitForSelector("main h1, [data-state=forbidden]");
			return (await desk.page.$('[data-state="forbidden"]'))
				? "forbidden"
				: "open";
		};
		expect(await chargesState()).toBe("open");
		await toggle(false);
		expect(await chargesState()).toBe("forbidden");
		await toggle(true);
		expect(await chargesState()).toBe("open");
		expect(admin.problems).toEqual([]);
		expect(desk.problems.filter((problem) => !problem.includes("403"))).toEqual(
			[]
		);
		await admin.page.close();
		await desk.page.close();
	});
});

describe("subscriptions and payments from the interface", () => {
	it("admin renews, collects two installments, credits are granted once, then refunds part", async () => {
		const { page, problems } = await openAs("admin", "en");
		const top = (inner: string) =>
			`::-p-xpath((//*[@role="dialog"])[last()]${inner})`;
		const submitTop = async () => {
			const before = await page.$$eval(
				'[role="dialog"]',
				(nodes) => nodes.length
			);
			await page.locator(top('//button[@type="submit"]')).click();
			await page.waitForFunction(
				(count) => document.querySelectorAll('[role="dialog"]').length < count,
				{ timeout: 15_000 },
				before
			);
			await page.waitForNetworkIdle({ idleTime: 300 });
		};
		const typeTop = async (name: string, value: string) => {
			await page.locator(top(`//input[@name="${name}"]`)).fill(value);
		};
		const memberSubscriptions = () =>
			stack.db
				.select({
					id: subscriptions.id,
					renewedFromId: subscriptions.renewedFromId,
					status: subscriptions.status,
				})
				.from(subscriptions)
				.where(eq(subscriptions.userId, ids.member));
		const openDetails = async (label: string) => {
			await page.goto(`${WEB}/admin/subscriptions`, {
				waitUntil: "networkidle0",
			});
			await page
				.locator(
					`::-p-xpath(//tr[contains(., "Demo member") and contains(., "${label}")]//button[contains(., "Details")])`
				)
				.click();
			await page.waitForSelector('[data-testid="subscription-actions"]');
		};

		await openDetails("Active");
		await page
			.locator('[data-testid="subscription-actions"] button::-p-text(Renew)')
			.click();
		await submitTop();
		const renewal = (await memberSubscriptions()).find(
			(row) => row.renewedFromId
		);
		expect(renewal?.status).toBe("pending_payment");

		const paid = async () =>
			await stack.db
				.select({ amount: payments.amountDirham, kind: payments.kind })
				.from(payments)
				.where(eq(payments.subscriptionId, renewal?.id ?? ""));
		// First installment: 40 of 100 LYD; still awaiting payment.
		await openDetails("Awaiting payment");
		await page
			.locator(
				'[data-testid="subscription-actions"] button::-p-text(Record payment)'
			)
			.click();
		await typeTop("amount", "40");
		await submitTop();
		expect(await paid()).toEqual([{ amount: 40_000, kind: "payment" }]);
		expect(
			(await memberSubscriptions()).find((row) => row.id === renewal?.id)
				?.status
		).toBe("pending_payment");
		// Settling payment: 60 LYD; the renewal becomes payable-complete.
		await page
			.locator(
				'[data-testid="subscription-actions"] button::-p-text(Record payment)'
			)
			.click();
		await typeTop("amount", "60");
		await submitTop();
		const status = (await memberSubscriptions()).find(
			(row) => row.id === renewal?.id
		)?.status;
		expect(["active", "scheduled"]).toContain(status);
		const grants = await stack.db
			.select({ delta: creditLedger.delta })
			.from(creditLedger)
			.where(
				and(
					eq(creditLedger.subscriptionId, renewal?.id ?? ""),
					eq(creditLedger.reason, "grant")
				)
			);
		expect(grants).toEqual([{ delta: 20 }]);

		// Partial refund of 10 LYD, recorded as its own row.
		await page.keyboard.press("Escape");
		await page.goto(`${WEB}/admin/subscriptions`, {
			waitUntil: "networkidle0",
		});
		await page
			.locator(
				`::-p-xpath((//tr[contains(., "Demo member")])[1]//button[contains(., "Details")])`
			)
			.click();
		await page.waitForSelector('[data-testid="subscription-actions"]');
		await page
			.locator('[data-testid="subscription-actions"] button::-p-text(Refund)')
			.click();
		await typeTop("amount", "10");
		await submitTop();
		const rows = await stack.db
			.select({ amount: payments.amountDirham, kind: payments.kind })
			.from(payments)
			.where(eq(payments.kind, "refund"));
		expect(rows).toEqual([{ amount: 10_000, kind: "refund" }]);
		expect(problems).toEqual([]);
		await page.close();
	}, 180_000);
});

/**
 * Controlled test time: a checked-in booking cannot be moved back in time (database trigger),
 * so each scenario's booking is placed in the test database already in use at a past time,
 * with the tariff frozen from the real quote endpoint. The overtime jobs are then run
 * directly instead of waiting for the scheduler; everything after that goes through Chrome.
 */
describe("overtime, corrections, discounts and extensions in Chrome (controlled time)", () => {
	const MINUTE = 60_000;
	const ZONE = "Africa/Tripoli";
	const rooms = { a: "", b: "" };
	const second = {
		email: "member2.e2e@example.test",
		id: "",
		phone: "+218930000104",
	};
	const state = { capCharge: "", xCharge: "", xEnd: new Date(), xId: "" };
	const ago = (minutes: number) => new Date(Date.now() - minutes * MINUTE);
	const dialog = (inner: string) =>
		`::-p-xpath((//*[@role="dialog"])[last()]${inner})`;
	const text = (page: Page, selector: string) =>
		page.$eval(selector, (node) => (node as HTMLElement).innerText);

	async function inUse(
		userId: string,
		spaceId: string,
		startsAt: Date,
		endsAt: Date
	) {
		const { terms } = await api<{ terms: OvertimeTerms }>(
			`/spaces/${spaceId}/overtime-terms?userId=${userId}`
		);
		const [row] = await stack.db
			.insert(bookings)
			.values({
				checkedInAt: startsAt,
				endsAt,
				overtimeTerms: terms,
				spaceId,
				startsAt,
				status: "checked_in",
				userId,
			})
			.returning({ endsAt: bookings.endsAt, id: bookings.id });
		const [open] = await stack.db
			.select({ id: visits.id })
			.from(visits)
			.where(and(eq(visits.userId, userId), isNull(visits.checkedOutAt)));
		if (!open) {
			await stack.db
				.insert(visits)
				.values({ checkedInAt: startsAt, checkInMethod: "manual", userId });
		}
		return row as { endsAt: Date; id: string };
	}

	const sessionOf = async (bookingId: string) =>
		(
			await stack.db
				.select()
				.from(overtimeSessions)
				.where(eq(overtimeSessions.bookingId, bookingId))
		)[0];
	const chargesOf = (bookingId: string) =>
		stack.db.select().from(charges).where(eq(charges.bookingId, bookingId));
	const chargeView = (id: string) =>
		api<{ discountDirham: number; dueDirham: number; paidDirham: number }>(
			`/admin/charges/${id}`
		);

	/** Submits the top dialog and waits for it to close (success). */
	async function submitDialog(page: Page) {
		const before = await page.$$eval('[role="dialog"]', (n) => n.length);
		await page.locator(dialog('//button[@type="submit"]')).click();
		await page.waitForFunction(
			(count) => document.querySelectorAll('[role="dialog"]').length < count,
			{ timeout: 15_000 },
			before
		);
		await page.waitForNetworkIdle({ idleTime: 300 });
	}

	/** Submits the top dialog and waits for an error toast with the given text. */
	async function submitRefused(page: Page, message: string) {
		await page.waitForFunction(
			() => !document.querySelector("[data-sonner-toast][data-type=error]"),
			{ timeout: 20_000 }
		);
		await page.locator(dialog('//button[@type="submit"]')).click();
		await page.waitForFunction(
			(wanted) =>
				[
					...document.querySelectorAll("[data-sonner-toast][data-type=error]"),
				].some((node) => node.textContent?.includes(wanted)),
			{ timeout: 15_000 },
			message
		);
		await page.keyboard.press("Escape");
	}

	async function openSecondMember() {
		const page = await freshPage(stack.browser, "en");
		const problems = watch(page);
		await signIn(page, second.email, PASSWORD);
		return { page, problems };
	}

	async function openCharge(page: Page, chargeId: string, tab: string) {
		await page.goto(`${WEB}/reception/charges`, { waitUntil: "networkidle0" });
		await page.locator(`[role="tab"]::-p-text(${tab})`).click();
		await page
			.locator(`tr[data-charge="${chargeId}"] button::-p-text(Details)`)
			.click();
		await page.waitForSelector('[data-testid="charge-detail"]');
		await page.waitForNetworkIdle({ idleTime: 300 });
	}

	beforeAll(async () => {
		await stack.db
			.update(user)
			.set({ approvalStatus: "approved" })
			.where(eq(user.id, ids.member));
		const created = await stack.auth.api.signUpEmail({
			body: {
				email: second.email,
				name: "Demo second member",
				password: PASSWORD,
				phone: second.phone,
			},
		});
		second.id = created.user.id;
		await stack.db
			.update(user)
			.set({ approvalStatus: "approved", role: "subscriber" })
			.where(eq(user.id, second.id));
		const [site] = await stack.db
			.select({ id: locations.id })
			.from(locations)
			.where(eq(locations.code, "HQ"));
		const type = await api<{ id: string }>("/admin/spaces/types", "POST", {
			bookingMode: "slot",
			code: "ot-room",
			nameAr: "غرفة اجتماعات",
			nameEn: "Meeting room",
			slotMinutes: 30,
		});
		for (const key of ["a", "b"] as const) {
			// biome-ignore lint/performance/noAwaitInLoops: two rooms, created in order.
			const room = await api<{ id: string }>("/admin/spaces", "POST", {
				capacity: 1,
				code: `OT-${key.toUpperCase()}`,
				locationId: site?.id,
				nameAr: `غرفة ${key}`,
				nameEn: `Room ${key}`,
				spaceTypeId: type.id,
			});
			rooms[key] = room.id;
		}
		// Test tariff: 12 LYD/hour in 15-minute units, automatic billing capped at 9 LYD.
		await api("/admin/overtime/policies", "POST", {
			autoChargeCapDirham: 9000,
			graceMinutes: 0,
			maxExtensionMinutes: 120,
			name: "E2E rooms",
			priority: 100,
			rateDirhamPerHour: 12_000,
			spaceTypeId: type.id,
			unitMinutes: 15,
		});
		await api(
			`/admin/staff/${ids.receptionist}/permissions/attendance.correct_exit`,
			"PUT"
		);
	}, 60_000);

	it("shows the live overtime counter and cost to member and reception, then bills once on vacate", async () => {
		const x = await inUse(ids.member, rooms.a, ago(80), ago(20));
		Object.assign(state, { xEnd: x.endsAt, xId: x.id });
		await startOvertime(stack.db);
		await startOvertime(stack.db);
		const member = await openAs("member", "en");
		const desk = await openAs("receptionist", "en");
		await member.page.goto(`${WEB}/attendance`, { waitUntil: "networkidle0" });
		const card = `[data-booking="${x.id}"]`;
		await member.page.waitForSelector(card);
		const first = await text(member.page, card);
		// 20 minutes past the end, 15-minute units: 30 billed minutes × 12 LYD/h = 6 LYD.
		expect(first).toContain("Running");
		expect(first).toContain("30 min");
		expect(first).toContain("6 LYD");
		expect(first).toContain("9 LYD");
		await desk.page.goto(`${WEB}/reception/occupancy`, {
			waitUntil: "networkidle0",
		});
		const row = `tr[data-overtime="${x.id}"]`;
		await desk.page.waitForSelector(row);
		const deskRow = await text(desk.page, row);
		expect(deskRow).toContain("30 min");
		expect(deskRow).toContain("6 LYD");

		// Live: the minutes past the end grow on the server clock without a reload.
		const before = Number(PAST_END.exec(first)?.[1]);
		expect(before).toBeGreaterThanOrEqual(20);
		await member.page.waitForFunction(
			(selector, value, pattern) => {
				const match = new RegExp(pattern).exec(
					(document.querySelector(selector) as HTMLElement | null)?.innerText ??
						""
				);
				return match !== null && Number(match[1]) > value;
			},
			{ polling: 1000, timeout: 100_000 },
			card,
			before,
			PAST_END.source
		);

		// Reception vacates the space: billing stops and one charge is created.
		await desk.page.locator(`${row} button::-p-text(Vacate space)`).click();
		await desk.page
			.locator(
				'::-p-xpath(//*[@role="alertdialog"]//button[contains(., "Confirm")])'
			)
			.click();
		await desk.page.waitForFunction(
			(selector) => !document.querySelector(selector),
			{ timeout: 40_000 },
			row
		);
		await startOvertime(stack.db);
		await watchOvertime(stack.db);
		expect(await sessionOf(x.id)).toMatchObject({
			amountDirham: 6000,
			billableMinutes: 30,
			status: "closed",
		});
		const billed = await chargesOf(x.id);
		expect(billed.map((c) => c.amountDirham)).toEqual([6000]);
		state.xCharge = billed[0]?.id ?? "";
		await member.page.goto(`${WEB}/charges`, { waitUntil: "networkidle0" });
		expect(await text(member.page, "main")).toContain("6 LYD");
		expect(member.problems).toEqual([]);
		expect(desk.problems).toEqual([]);
		await member.page.close();
		await desk.page.close();
	}, 240_000);

	it("corrects an exit time at reception and applies the recalculated charge exactly once", async () => {
		const desk = await openAs("receptionist", "en");
		await desk.page.goto(`${WEB}/reception/corrections`, {
			waitUntil: "networkidle0",
		});
		await desk.page.locator('[role="tab"]::-p-text(Bookings)').click();
		await desk.page
			.locator(
				'::-p-xpath(//tr[contains(., "Demo member") and contains(., "OT-A")]//button[contains(., "Correct")])'
			)
			.click();
		// Actual exit 10 minutes after the end: one 15-minute unit = 3 LYD instead of 6.
		const corrected = new Date(state.xEnd.getTime() + 10 * MINUTE);
		const day = new Intl.DateTimeFormat("en-CA", { timeZone: ZONE }).format(
			corrected
		);
		const time = new Intl.DateTimeFormat("en-GB", {
			hour: "2-digit",
			hourCycle: "h23",
			minute: "2-digit",
			timeZone: ZONE,
		}).format(corrected);
		await desk.page.select(
			'[role="dialog"] select[name="field"]',
			"checked_out_at"
		);
		await desk.page.locator('[role="dialog"] input[name="date"]').fill(day);
		await desk.page.locator('[role="dialog"] input[name="time"]').fill(time);
		await desk.page
			.locator('[role="dialog"] input[name="reason"]')
			.fill("Left earlier, confirmed on camera");
		await submitDialog(desk.page);
		const rows = await stack.db
			.select()
			.from(attendanceCorrections)
			.where(eq(attendanceCorrections.bookingId, state.xId));
		expect(rows).toHaveLength(1);
		expect(rows[0]?.financialDeltaDirham).toBe(-3000);
		// The receptionist cannot adjust charges: the amount waits for an administrator.
		expect((await chargeView(state.xCharge)).dueDirham).toBe(6000);

		const admin = await openAs("admin", "en");
		await admin.page.goto(`${WEB}/reception/corrections`, {
			waitUntil: "networkidle0",
		});
		const apply = admin.page.locator("button::-p-text(Apply to the charge)");
		await apply.click();
		await admin.page.waitForFunction(
			() =>
				![...document.querySelectorAll("button")].some(
					(b) => b.textContent === "Apply to the charge"
				),
			{ timeout: 20_000 }
		);
		expect((await chargeView(state.xCharge)).dueDirham).toBe(3000);
		await expect(
			api(
				`/reception/attendance/corrections/${rows[0]?.id}/apply-financial`,
				"POST"
			)
		).rejects.toThrow("409");
		const adjustments = await stack.db
			.select({ delta: chargeAdjustments.deltaDirham })
			.from(chargeAdjustments)
			.where(eq(chargeAdjustments.chargeId, state.xCharge));
		expect(adjustments).toEqual([{ delta: -3000 }]);
		const member = await openAs("member", "en");
		await member.page.goto(`${WEB}/charges`, { waitUntil: "networkidle0" });
		expect(await text(member.page, "main")).toContain("3 LYD");
		expect(desk.problems).toEqual([]);
		expect(admin.problems).toEqual([]);
		expect(member.problems).toEqual([]);
		await Promise.all([
			desk.page.close(),
			admin.page.close(),
			member.page.close(),
		]);
	}, 180_000);

	it("stops at the automatic cap, holds the charge for approval and limits reception discounts", async () => {
		const y = await inUse(second.id, rooms.b, ago(110), ago(50));
		await startOvertime(stack.db);
		await watchOvertime(stack.db);
		await watchOvertime(stack.db);
		// 50 minutes past the end would be 60 billed minutes = 12 LYD; the cap holds it at 9.
		expect(await sessionOf(y.id)).toMatchObject({
			amountDirham: 9000,
			endReason: "cap",
			status: "review",
		});
		const held = await chargesOf(y.id);
		expect(held).toHaveLength(1);
		expect(held[0]).toMatchObject({ amountDirham: 9000, requiresReview: true });
		state.capCharge = held[0]?.id ?? "";

		const person = await openSecondMember();
		await person.page.goto(`${WEB}/attendance`, { waitUntil: "networkidle0" });
		const card = await text(person.page, `[data-booking="${y.id}"]`);
		expect(card).toContain("In review");
		expect(card).toContain("9 LYD");

		const desk = await openAs("receptionist", "en");
		await openCharge(desk.page, state.capCharge, "Awaiting review");
		const detail = await text(desk.page, '[data-testid="charge-detail"]');
		expect(detail).toContain("Cap reached");
		expect(detail).toContain("Still inside");
		expect(detail).not.toContain("Approve");
		expect(detail).not.toContain("Discount\n");
		expect(await desk.page.$("::-p-text(Collect)")).toBeNull();

		const admin = await openAs("admin", "en");
		await openCharge(admin.page, state.capCharge, "Awaiting review");
		await admin.page
			.locator('[data-testid="charge-detail"] button::-p-text(Approve)')
			.click();
		await submitDialog(admin.page);
		const [approved] = await stack.db
			.select({ approvedAt: charges.approvedAt })
			.from(charges)
			.where(eq(charges.id, state.capCharge));
		expect(approved?.approvedAt).not.toBeNull();

		// Discounts: granted permission, but a 0 % limit until the administrator sets one.
		await api(
			`/admin/staff/${ids.receptionist}/permissions/charge.discount`,
			"PUT"
		);
		const discount = async (amount: string) => {
			await desk.page
				.locator('[data-testid="charge-detail"] button::-p-text(Discount)')
				.click();
			await desk.page.locator(dialog('//input[@name="amount"]')).fill(amount);
			await desk.page
				.locator(dialog('//input[@name="reason"]'))
				.fill("Loyal member");
		};
		const LIMIT = "The discount exceeds your allowed limit.";
		await openCharge(desk.page, state.capCharge, "Unpaid");
		await discount("0.6");
		await submitRefused(desk.page, LIMIT);

		await admin.page.goto(`${WEB}/admin/staff`, { waitUntil: "networkidle0" });
		await admin.page
			.locator(
				`tr[data-staff="${ACCOUNTS.receptionist.email}"] button::-p-text(Manage permissions)`
			)
			.click();
		await admin.page
			.locator('[role="dialog"] input[name="maxPercent"]')
			.fill("10");
		await admin.page
			.locator('[role="dialog"] form button[type="submit"]')
			.click();
		await admin.page.waitForNetworkIdle({ idleTime: 500 });

		await openCharge(desk.page, state.capCharge, "Unpaid");
		await discount("0.6");
		await submitDialog(desk.page);
		await discount("0.4");
		await submitRefused(desk.page, LIMIT);
		// A double click on submit is applied once (one idempotency key per discount).
		await discount("0.3");
		await desk.page
			.locator(dialog('//button[@type="submit"]'))
			.click({ count: 2 });
		await desk.page.waitForFunction(
			() => !document.querySelector('[role="dialog"]'),
			{ timeout: 15_000 }
		);
		await desk.page.waitForNetworkIdle({ idleTime: 500 });
		const discounts = await stack.db
			.select({ delta: chargeAdjustments.deltaDirham })
			.from(chargeAdjustments)
			.where(
				and(
					eq(chargeAdjustments.chargeId, state.capCharge),
					eq(chargeAdjustments.kind, "discount")
				)
			);
		expect(discounts.map((d) => d.delta).sort((a, b) => a - b)).toEqual([
			-600, -300,
		]);
		expect(await chargeView(state.capCharge)).toMatchObject({
			discountDirham: 900,
			dueDirham: 8100,
		});
		await person.page.goto(`${WEB}/charges`, { waitUntil: "networkidle0" });
		expect(await text(person.page, "main")).toContain("8.1 LYD");

		expect(person.problems).toEqual([]);
		expect(admin.problems).toEqual([]);
		// The two refused discounts are expected 409 answers.
		expect(desk.problems.filter((p) => !p.includes("409"))).toEqual([]);
		await Promise.all([
			person.page.close(),
			desk.page.close(),
			admin.page.close(),
		]);
	}, 240_000);

	it("extends a booking in use while the room is free and refuses when the next booking needs it", async () => {
		const z = await inUse(
			ids.member,
			rooms.a,
			ago(15),
			new Date(Date.now() + 30 * MINUTE)
		);
		const end = z.endsAt.getTime();
		// The next person's booking starts 45 minutes after the original end.
		await stack.db.insert(bookings).values({
			endsAt: new Date(end + 105 * MINUTE),
			spaceId: rooms.a,
			startsAt: new Date(end + 45 * MINUTE),
			status: "confirmed",
			userId: second.id,
		});
		const member = await openAs("member", "en");
		const extend = async () => {
			await member.page.goto(`${WEB}/bookings`, { waitUntil: "networkidle0" });
			await member.page
				.locator(
					'[data-testid="my-bookings"] li[data-booking-status="checked_in"] button::-p-text(Extend)'
				)
				.click();
			await member.page.select('[role="dialog"] select[name="minutes"]', "30");
		};
		const current = async () =>
			(
				await stack.db
					.select({
						endsAt: bookings.endsAt,
						originalEndsAt: bookings.originalEndsAt,
					})
					.from(bookings)
					.where(eq(bookings.id, z.id))
			)[0];
		await extend();
		await submitDialog(member.page);
		expect(await current()).toEqual({
			endsAt: new Date(end + 30 * MINUTE),
			originalEndsAt: new Date(end),
		});
		// Another 30 minutes would overlap the next booking in a one-person room.
		await extend();
		await submitRefused(member.page, "No capacity is left at this time.");
		expect((await current())?.endsAt).toEqual(new Date(end + 30 * MINUTE));
		await member.page.goto(`${WEB}/attendance`, { waitUntil: "networkidle0" });
		expect(await text(member.page, `[data-booking="${z.id}"]`)).toContain(
			"Originally ended at"
		);
		expect(member.problems.filter((p) => !p.includes("409"))).toEqual([]);
		await member.page.close();
	}, 180_000);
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
