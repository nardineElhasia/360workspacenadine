/// <reference lib="dom" />
/**
 * Day 10 cycle 2 in Chrome (`workspace360_e2e_test`): the reception bookings dashboard's
 * loading / empty / error / unauthorized states, filters kept in the URL, one staff action
 * persisted in PostgreSQL, and a script-tag booking note rendered as plain text.
 * Run: `npm run test:e2e -w server -- day10-desk` (stop `npm run dev` first).
 */
import { session, user } from "@360workspacenadine/db/schema/auth";
import { bookings } from "@360workspacenadine/db/schema/bookings";
import { eq } from "drizzle-orm";
import type { HTTPRequest, Page } from "puppeteer-core";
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
const DESK = `${WEB}/reception/bookings`;
const BOOKINGS_API = "/api/v1/reception/bookings?";
const EMPTY_DAY = "2030-01-15";
const XSS_NOTE =
	'<script>window.__xss = 1</script><img src="x" onerror="window.__xss = 2">';
const ACCOUNTS = {
	admin: { email: "admin.desk@example.test", phone: "+218930002001" },
	member: { email: "member.desk@example.test", phone: "+218930002003" },
	receptionist: { email: "desk.desk@example.test", phone: "+218930002002" },
} as const;
type Role = keyof typeof ACCOUNTS;

let stack: Stack;
let bookingId = "";
const ids: Record<Role, string> = { admin: "", member: "", receptionist: "" };
const tomorrow = new Intl.DateTimeFormat("en-CA", {
	timeZone: "Africa/Tripoli",
}).format(new Date(Date.now() + 86_400_000));

async function adminApi<T>(cookie: string, path: string, body: unknown) {
	const response = await fetch(`${API}/api/v1${path}`, {
		body: JSON.stringify(body),
		headers: {
			"Content-Type": "application/json",
			Cookie: cookie,
			Origin: WEB,
		},
		method: "POST",
	});
	if (!response.ok) {
		throw new Error(`${path}: ${response.status} ${await response.text()}`);
	}
	return (await response.json()) as T;
}

async function deskPage(url = DESK) {
	const page = await freshPage(stack.browser);
	await signIn(page, ACCOUNTS.receptionist.email, PASSWORD);
	await page.goto(url, { waitUntil: "networkidle0" });
	return page;
}

const bookingRow = (page: Page) =>
	page.waitForSelector(`tr[data-booking="${bookingId}"]`, { timeout: 60_000 });

/** Sets a React-controlled input the way typing would. */
const setInput = (page: Page, selector: string, value: string) =>
	page.$eval(
		selector,
		(input, next) => {
			Object.getOwnPropertyDescriptor(
				HTMLInputElement.prototype,
				"value"
			)?.set?.call(input, next);
			input.dispatchEvent(new Event("input", { bubbles: true }));
		},
		value
	);

const query = (page: Page) => new URL(page.url()).searchParams;

beforeAll(async () => {
	stack = await startStack();
	for (const role of Object.keys(ACCOUNTS) as Role[]) {
		const { email, phone } = ACCOUNTS[role];
		// biome-ignore lint/performance/noAwaitInLoops: three accounts, in order.
		const created = await stack.auth.api.signUpEmail({
			body: { email, name: `Desk ${role}`, password: PASSWORD, phone },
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
	const login = await fetch(`${API}/api/auth/sign-in/email`, {
		body: JSON.stringify({ email: ACCOUNTS.admin.email, password: PASSWORD }),
		headers: { "Content-Type": "application/json", Origin: WEB },
		method: "POST",
	});
	const cookie = login.headers
		.getSetCookie()
		.map((value) => value.split(";")[0])
		.join("; ");
	// Reference data through the real admin API (test values only).
	const site = await adminApi<{ id: string }>(
		cookie,
		"/admin/devices/locations",
		{
			code: "HQ",
			kind: "site",
			nameAr: "المقر",
			nameEn: "HQ",
		}
	);
	const type = await adminApi<{ id: string }>(cookie, "/admin/spaces/types", {
		bookingMode: "slot",
		code: "meeting-room",
		nameAr: "قاعة اجتماعات",
		nameEn: "Meeting room",
		slotMinutes: 60,
	});
	const space = await adminApi<{ id: string }>(cookie, "/admin/spaces", {
		capacity: 6,
		code: "ROOM-1",
		locationId: site.id,
		nameAr: "القاعة 1",
		nameEn: "Room 1",
		spaceTypeId: type.id,
	});
	// The member's booking for tomorrow, 10:00–12:00 Tripoli time.
	const [row] = await stack.db
		.insert(bookings)
		.values({
			endsAt: new Date(`${tomorrow}T12:00:00+02:00`),
			spaceId: space.id,
			startsAt: new Date(`${tomorrow}T10:00:00+02:00`),
			status: "confirmed",
			userId: ids.member,
		})
		.returning({ id: bookings.id });
	bookingId = row?.id ?? "";
}, 240_000);

afterAll(async () => {
	await stack?.stop();
});

describe("Day 10 desk dashboard in Chrome", () => {
	it("keeps date, span and status in the URL; refresh and a shared link restore the view", async () => {
		const page = await deskPage();
		await setInput(page, 'input[type="date"]', tomorrow);
		await page.waitForFunction(
			(day) => new URL(location.href).searchParams.get("date") === day,
			{},
			tomorrow
		);
		const [days, status] = await page.$$("select");
		await days?.select("7");
		await status?.select("confirmed");
		await page.waitForFunction(
			() => new URL(location.href).searchParams.get("status") === "confirmed"
		);
		expect(Object.fromEntries(query(page))).toEqual({
			date: tomorrow,
			days: "7",
			status: "confirmed",
		});
		await bookingRow(page);
		const shared = page.url();

		await page.reload({ waitUntil: "networkidle0" });
		await bookingRow(page);
		const restored = await page.$$eval("input[type=date], select", (nodes) =>
			nodes.map((node) => (node as HTMLInputElement).value)
		);
		expect(restored).toEqual([tomorrow, "7", "confirmed"]);

		// The same link opened by another member of staff shows the same view.
		const other = await freshPage(stack.browser);
		await signIn(other, ACCOUNTS.admin.email, PASSWORD);
		await other.goto(shared, { waitUntil: "networkidle0" });
		await bookingRow(other);
		expect(
			await other.$$eval("input[type=date], select", (nodes) =>
				nodes.map((node) => (node as HTMLInputElement).value)
			)
		).toEqual([tomorrow, "7", "confirmed"]);
		// A status that excludes the booking hides it (the filter really applies).
		await page.goto(`${DESK}?date=${tomorrow}&status=cancelled`, {
			waitUntil: "networkidle0",
		});
		await page.waitForSelector("[data-state=empty]");
		await other.browserContext().close();
		await page.browserContext().close();
	});

	it("empty: a day without bookings says so", async () => {
		const page = await deskPage(`${DESK}?date=${EMPTY_DAY}`);
		const empty = await page.waitForSelector("[data-state=empty]");
		expect(await empty?.evaluate((node) => node.textContent)).toContain(
			"No bookings in this period."
		);
		await page.browserContext().close();
	});

	it("loading: skeleton placeholders while the list is on its way", async () => {
		const page = await deskPage(`${DESK}?date=${EMPTY_DAY}`);
		await page.waitForSelector("[data-state=empty]");
		await page.setRequestInterception(true);
		page.on("request", (request: HTTPRequest) => {
			if (request.url().includes(BOOKINGS_API)) {
				setTimeout(() => request.continue(), 2500);
				return;
			}
			request.continue();
		});
		// A new date has no cached data: the list shows skeletons until the response arrives.
		await setInput(page, 'input[type="date"]', tomorrow);
		const loading = await page.waitForSelector("[data-state=loading]", {
			timeout: 2000,
		});
		expect(
			await loading?.evaluate((node) => node.getAttribute("aria-busy"))
		).toBe("true");
		expect(
			await page.$$eval(
				"[data-state=loading] [data-slot=skeleton]",
				(nodes) => nodes.length
			)
		).toBeGreaterThan(0);
		await bookingRow(page);
		expect(await page.$("[data-state=loading]")).toBeNull();
		await page.browserContext().close();
	});

	it("error: a server failure shows the message and Try again recovers", async () => {
		const page = await deskPage(`${DESK}?date=${EMPTY_DAY}`);
		await page.waitForSelector("[data-state=empty]");
		const simulate: { failing: boolean } = { failing: true };
		let failures = 0;
		await page.setRequestInterception(true);
		page.on("request", (request: HTTPRequest) => {
			if (simulate.failing && request.url().includes(BOOKINGS_API)) {
				failures += 1;
				request.respond({
					body: JSON.stringify({
						error: { code: "INTERNAL", message: "Simulated failure" },
					}),
					contentType: "application/json",
					headers: {
						"Access-Control-Allow-Credentials": "true",
						"Access-Control-Allow-Origin": WEB,
					},
					status: 500,
				});
				return;
			}
			request.continue();
		});
		await setInput(page, 'input[type="date"]', tomorrow);
		const error = await page.waitForSelector("[data-state=error]", {
			timeout: 30_000,
		});
		expect(await error?.evaluate((node) => node.getAttribute("role"))).toBe(
			"alert"
		);
		expect(await error?.evaluate((node) => node.textContent)).toContain(
			"The request could not be completed"
		);
		// Server errors are retried twice before the error is shown.
		expect(failures).toBe(3);
		simulate.failing = false;
		await page.locator("[data-state=error] button::-p-text(Try again)").click();
		await bookingRow(page);
		expect(await page.$("[data-state=error]")).toBeNull();
		await page.browserContext().close();
	});

	it("unauthorized: an expired session sends the desk to the login page", async () => {
		const page = await deskPage(`${DESK}?date=${EMPTY_DAY}`);
		await page.waitForSelector("[data-state=empty]");
		await stack.db
			.update(session)
			.set({ expiresAt: new Date(Date.now() - 60_000) })
			.where(eq(session.userId, ids.receptionist));
		// The next request (a filter change) is refused with 401 → back to login.
		const statuses: number[] = [];
		page.on("response", (response) => {
			if (response.url().includes(BOOKINGS_API)) {
				statuses.push(response.status());
			}
		});
		await setInput(page, 'input[type="date"]', tomorrow);
		await page.waitForFunction(() => location.pathname === "/login", {
			timeout: 30_000,
		});
		expect(statuses).toContain(401);
		await page.browserContext().close();
	});

	it("unauthorized: an invalid session cookie sends the desk to the login page", async () => {
		const page = await deskPage(`${DESK}?date=${EMPTY_DAY}`);
		await page.waitForSelector("[data-state=empty]");
		await page.browserContext().setCookie({
			domain: "localhost",
			httpOnly: true,
			name: "better-auth.session_token",
			path: "/",
			sameSite: "Lax",
			secure: true,
			value: "tampered.value",
		});
		await page.reload({ waitUntil: "networkidle0" });
		await page.waitForFunction(() => location.pathname === "/login", {
			timeout: 30_000,
		});
		await page.browserContext().close();
	});

	it("cancels a booking from the dashboard with a script-tag note: stored, shown as text, never run", async () => {
		const page = await deskPage(`${DESK}?date=${tomorrow}`);
		await bookingRow(page);
		await page
			.locator(
				`tr[data-booking="${bookingId}"] button::-p-text(Cancel booking)`
			)
			.click();
		await page.waitForSelector('[role="dialog"] input[name="reason"]');
		await page.type('[role="dialog"] input[name="reason"]', XSS_NOTE);
		await page.click('[role="dialog"] button[type="submit"]');
		await page.waitForFunction(
			(id) =>
				document
					.querySelector(`tr[data-booking="${id}"]`)
					?.textContent?.includes("Cancelled"),
			{ timeout: 30_000 },
			bookingId
		);

		// Persisted in PostgreSQL exactly as typed.
		const [stored] = await stack.db
			.select({ reason: bookings.cancelReason, status: bookings.status })
			.from(bookings)
			.where(eq(bookings.id, bookingId));
		expect(stored).toEqual({ reason: XSS_NOTE, status: "cancelled" });

		// Still cancelled after a refresh of the dashboard.
		await page.reload({ waitUntil: "networkidle0" });
		const after = await bookingRow(page);
		expect(await after?.evaluate((node) => node.textContent)).toContain(
			"Cancelled"
		);
		expect(
			await page.evaluate(() => (window as { __xss?: number }).__xss)
		).toBeUndefined();

		// The member sees the note as plain text; the script and the image handler never run.
		const member = await freshPage(stack.browser);
		await signIn(member, ACCOUNTS.member.email, PASSWORD);
		for (const pass of [1, 2]) {
			// biome-ignore lint/performance/noAwaitInLoops: first load, then a refresh.
			await (pass === 1
				? member.goto(`${WEB}/bookings`, { waitUntil: "networkidle0" })
				: member.reload({ waitUntil: "networkidle0" }));
			const item = await member.waitForSelector(
				'[data-testid="my-bookings"] li[data-booking-status="cancelled"]'
			);
			const shown = await item?.evaluate((node) => ({
				images: node.querySelectorAll("img").length,
				scripts: node.querySelectorAll("script").length,
				text: (node as HTMLElement).innerText,
			}));
			expect(shown?.text).toContain(XSS_NOTE);
			expect(shown?.scripts).toBe(0);
			expect(shown?.images).toBe(0);
			expect(
				await member.evaluate(() => (window as { __xss?: number }).__xss)
			).toBeUndefined();
		}
		await member.browserContext().close();
		await page.browserContext().close();
	});
});
