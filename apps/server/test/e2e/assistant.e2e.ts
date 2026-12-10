/// <reference lib="dom" />
/**
 * 360 Assistant in Chrome (`workspace360_e2e_test`): Chrome → Next.js → the real
 * `/dev/ai/assistant-turn` route (session, permission, delimiting, Zod guard) → a scripted
 * model in place of the Claude Agent SDK, so the test is deterministic and spends no
 * tokens. Availability, credits and the booking itself use the real APIs and database.
 * The live model is measured separately (`npm run eval:assistant -w server`).
 * Run: `npm run test:e2e -w server -- assistant` (stop `npm run dev` first).
 */
import { user } from "@360workspacenadine/db/schema/auth";
import { creditLedger } from "@360workspacenadine/db/schema/billing";
import { bookings } from "@360workspacenadine/db/schema/bookings";
import { systemSettings } from "@360workspacenadine/db/schema/system";
import { and, eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import type { Page } from "puppeteer-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { type AssistantTurn, validateTurn } from "../../demo/day11/assistant";
import { DemoError } from "../../demo/day11/booking-draft";
import { createDay11PlaygroundRoutes } from "../../demo/day11/http";
import type { AppEnv } from "../../src/context";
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
const MEMBER = {
	email: "member.assistant@example.test",
	phone: "+218930003003",
};
const ADMIN = { email: "admin.assistant@example.test", phone: "+218930003001" };
const ROOM = "Meeting room";
const MEETING_MINUTES = 600;
const LONG_TIMEOUT = 120_000;

const tomorrow = new Intl.DateTimeFormat("en-CA", {
	timeZone: "Africa/Tripoli",
}).format(new Date(Date.now() + 86_400_000));
const at = (time: string) => `${tomorrow}T${time}:00+02:00`;

/** The scripted model: one validated turn per known message (unknown → help). */
const SCRIPT: Record<string, AssistantTurn | "timeout"> = {
	"How much are the plans?": {
		answer: "The Monthly plan costs 100 LYD and includes meeting minutes.",
		cards: [{ highlightId: null, ids: [], kind: "plans" }],
		draft: {
			date: null,
			endsAt: null,
			missingFields: ["space", "date"],
			spaceHint: null,
			startsAt: null,
		},
		intent: "question",
	},
	"Meeting room tomorrow from 10 to 12": {
		answer: null,
		cards: [],
		draft: {
			date: tomorrow,
			endsAt: at("12:00"),
			missingFields: [],
			spaceHint: ROOM,
			startsAt: at("10:00"),
		},
		intent: "book",
	},
	"make it 11 to 1": {
		answer: null,
		cards: [],
		draft: {
			date: tomorrow,
			endsAt: at("13:00"),
			missingFields: [],
			spaceHint: ROOM,
			startsAt: at("11:00"),
		},
		intent: "change",
	},
	slow: "timeout",
	"أريد حجز مساحة": {
		answer: null,
		cards: [],
		draft: {
			date: null,
			endsAt: null,
			missingFields: ["space", "date"],
			spaceHint: null,
			startsAt: null,
		},
		intent: "book",
	},
};
const HELP: AssistantTurn = {
	answer: null,
	cards: [],
	draft: {
		date: null,
		endsAt: null,
		missingFields: ["space", "date"],
		spaceHint: null,
		startsAt: null,
	},
	intent: "help",
};

let stack: Stack;
let adminCookie = "";
let memberId = "";
const turns: { current: unknown; message: string }[] = [];

function scriptedTurn(input: { current: unknown; message: string }) {
	turns.push(input);
	const scripted = SCRIPT[input.message] ?? HELP;
	if (scripted === "timeout") {
		return Promise.reject(
			new DemoError("Cancelled after 60000 ms (timeout)", { kind: "timeout" })
		);
	}
	return Promise.resolve({
		answerStatus: scripted.answer ? ("ok" as const) : ("none" as const),
		costUsd: 0,
		raw: scripted,
		toolsUsed: [],
		turn: validateTurn(scripted),
		unsupported: [],
	});
}

async function api<T>(path: string, body?: unknown): Promise<T> {
	const response = await fetch(`${API}/api/v1${path}`, {
		body: body === undefined ? undefined : JSON.stringify(body),
		headers: {
			"Content-Type": "application/json",
			Cookie: adminCookie,
			Origin: WEB,
		},
		method: body === undefined ? "GET" : "POST",
	});
	if (!response.ok) {
		throw new Error(`${path}: ${response.status} ${await response.text()}`);
	}
	return (await response.json()) as T;
}

async function account(
	who: { email: string; phone: string },
	role: "admin" | "subscriber"
) {
	const created = await stack.auth.api.signUpEmail({
		body: {
			email: who.email,
			name: `Assistant ${role}`,
			password: PASSWORD,
			phone: who.phone,
		},
	});
	await stack.db
		.update(user)
		.set({ approvalStatus: "approved", role })
		.where(eq(user.id, created.user.id));
	return created.user.id;
}

async function openAssistant(locale: "ar" | "en", width = 1280) {
	const page = await freshPage(stack.browser, locale);
	await page.setViewport({ height: 900, width });
	const problems: string[] = [];
	page.on("pageerror", (error) => problems.push(String(error)));
	await signIn(page, MEMBER.email, PASSWORD);
	await page.click('[data-testid="assistant-launcher"]');
	await page.waitForSelector('[data-testid="assistant-panel"]');
	return { page, problems };
}

async function say(page: Page, text: string) {
	const before = turns.length;
	await page.type('[data-testid="assistant-input"]', text);
	await page.keyboard.press("Enter");
	await page.waitForFunction(
		(count) =>
			document.querySelectorAll('[data-role="member"]').length >= count,
		{},
		1
	);
	await waitForTurn(before);
}

async function waitForTurn(before: number) {
	const deadline = Date.now() + LONG_TIMEOUT;
	while (turns.length <= before && Date.now() < deadline) {
		// biome-ignore lint/performance/noAwaitInLoops: polling the scripted model's call log.
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
}

const step = (page: Page) =>
	page.$eval('[data-testid="assistant-step"]', (node) =>
		node.getAttribute("data-step")
	);

async function waitForStep(page: Page, kind: string) {
	await page.waitForSelector(
		`[data-testid="assistant-step"][data-step="${kind}"]`,
		{
			timeout: LONG_TIMEOUT,
		}
	);
}

beforeAll(async () => {
	stack = await startStack({
		devRoutes: new Hono<AppEnv>().route(
			"/ai",
			createDay11PlaygroundRoutes({
				credentials: () => ({ CLAUDE_CODE_OAUTH_TOKEN: "e2e-only" }),
				turn: scriptedTurn,
			})
		),
	});
	await stack.db
		.insert(systemSettings)
		.values([{ key: "openingHours", value: { end: "23:59", start: "00:00" } }])
		.onConflictDoUpdate({
			set: { value: sql`excluded.value` },
			target: systemSettings.key,
		});
	await account(ADMIN, "admin");
	memberId = await account(MEMBER, "subscriber");
	const signedIn = await fetch(`${API}/api/auth/sign-in/email`, {
		body: JSON.stringify({ email: ADMIN.email, password: PASSWORD }),
		headers: { "Content-Type": "application/json", Origin: WEB },
		method: "POST",
	});
	adminCookie = signedIn.headers
		.getSetCookie()
		.map((cookie) => cookie.split(";")[0])
		.join("; ");
	// Reference data through the real admin API (test values, not business data).
	const site = await api<{ id: string }>("/admin/devices/locations", {
		code: "HQ",
		kind: "site",
		nameAr: "المقر",
		nameEn: "HQ",
	});
	const plan = await api<{ id: string }>("/admin/plans", {
		billingUnit: "month",
		code: "e2e-assistant",
		credits: [{ amount: MEETING_MINUTES, creditType: "meeting_minutes" }],
		durationDays: 30,
		nameAr: "شهري",
		nameEn: "Monthly",
		priceDirham: 100_000,
	});
	const room = await api<{ id: string }>("/admin/spaces/types", {
		bookingMode: "slot",
		code: "meeting-room",
		consumesCredit: "meeting_minutes",
		maxMinutes: 240,
		minMinutes: 30,
		nameAr: "غرفة اجتماعات",
		nameEn: ROOM,
		slotMinutes: 30,
	});
	const seat = await api<{ id: string }>("/admin/spaces/types", {
		bookingMode: "daily",
		code: "shared-seat",
		nameAr: "مقعد مشترك",
		nameEn: "Shared seat",
	});
	await api("/admin/spaces", {
		capacity: 1,
		code: "ROOM-A",
		locationId: site.id,
		nameAr: "غرفة أ",
		nameEn: "Room A",
		spaceTypeId: room.id,
	});
	await api("/admin/spaces", {
		capacity: 10,
		code: "OPEN-1",
		locationId: site.id,
		nameAr: "المساحة المفتوحة",
		nameEn: "Open area",
		spaceTypeId: seat.id,
	});
	const subscription = await api<{ id: string }>("/admin/subscriptions", {
		planId: plan.id,
		userId: memberId,
	});
	await api(`/admin/subscriptions/${subscription.id}/payments`, {
		amountDirham: 100_000,
		method: "cash",
	});
}, 240_000);

afterAll(async () => {
	await stack?.stop();
});

describe("360 Assistant in the browser", () => {
	it("books after a multi-turn correction, only on explicit confirmation", async () => {
		const { page, problems } = await openAssistant("en");
		await page.waitForSelector('[data-testid="assistant-suggestions"]');

		await say(page, "Meeting room tomorrow from 10 to 12");
		await waitForStep(page, "space");
		const recap = await page.$eval(
			'[data-testid="assistant-recap"]',
			(n) => n.textContent
		);
		expect(recap).toContain(ROOM);
		await page.click(
			'[data-testid="assistant-spaces"] button[data-space="ROOM-A"]'
		);
		await waitForStep(page, "summary");

		// Correction: the server receives the known booking and the change replaces the time.
		await say(page, "make it 11 to 1");
		expect(turns.at(-1)?.current).toMatchObject({
			spaceHint: ROOM,
			startsAt: at("10:00"),
		});
		await waitForStep(page, "space");
		await page.click(
			'[data-testid="assistant-spaces"] button[data-space="ROOM-A"]'
		);
		await waitForStep(page, "summary");
		await page.waitForSelector('[data-testid="assistant-credit-use"]');
		const credit = await page.$eval(
			'[data-testid="assistant-credit-use"]',
			(n) => n.textContent
		);
		expect(credit).toContain("120");

		const none = await stack.db
			.select()
			.from(bookings)
			.where(eq(bookings.userId, memberId));
		expect(none).toHaveLength(0);

		await page.click('[data-testid="assistant-confirm"]');
		await page.waitForSelector('[data-role="assistant"][data-tone="success"]', {
			timeout: LONG_TIMEOUT,
		});
		const [booking] = await stack.db
			.select()
			.from(bookings)
			.where(eq(bookings.userId, memberId));
		expect(booking?.startsAt.toISOString()).toBe(
			new Date(at("11:00")).toISOString()
		);
		expect(booking?.endsAt.toISOString()).toBe(
			new Date(at("13:00")).toISOString()
		);
		const [usage] = await stack.db
			.select({ delta: creditLedger.delta })
			.from(creditLedger)
			.where(
				and(
					eq(creditLedger.bookingId, booking?.id ?? ""),
					eq(creditLedger.reason, "usage")
				)
			);
		expect(usage?.delta).toBe(-120);
		expect(problems).toEqual([]);
		await page.close();
	});

	it("finishes with pickers alone after one message (Arabic, RTL, phone)", async () => {
		const { page, problems } = await openAssistant("ar", 390);
		const before = turns.length;
		await say(page, "أريد حجز مساحة");
		await waitForStep(page, "type");
		await page.click(
			'[data-testid="assistant-type-options"] button[data-type="shared-seat"]'
		);
		await waitForStep(page, "date");
		await page.click(
			`[data-testid="assistant-date"] button[data-day="${tomorrow}"]`
		);
		await waitForStep(page, "space");
		await page.click(
			'[data-testid="assistant-spaces"] button[data-space="OPEN-1"]'
		);
		await waitForStep(page, "summary");
		// Only the first message needed the model; every picker answered locally.
		expect(turns.length - before).toBe(1);
		const layout = await page.evaluate(() => {
			const panel = document.querySelector('[data-testid="assistant-panel"]');
			const box = panel?.getBoundingClientRect();
			return {
				dir: document.documentElement.dir,
				fullScreen: box?.width === window.innerWidth,
				overflow: document.documentElement.scrollWidth > window.innerWidth,
			};
		});
		expect(layout).toEqual({ dir: "rtl", fullScreen: true, overflow: false });
		expect(await step(page)).toBe("summary");
		expect(problems).toEqual([]);
		await page.close();
	});

	it("starts a booking from the welcome card without AI and keeps the chat across pages", async () => {
		const { page, problems } = await openAssistant("en");
		const before = turns.length;
		await page.click('[data-testid="assistant-start-card"]');
		await waitForStep(page, "type");
		expect(turns.length).toBe(before);

		// Minimize, move to another page, reopen: the conversation and the step remain.
		await page.click('[data-testid="assistant-close"]');
		await page.click('a[href="/bookings"]');
		await page.waitForFunction(() => location.pathname.startsWith("/bookings"));
		await page.click('[data-testid="assistant-launcher"]');
		await waitForStep(page, "type");
		expect(await page.$$('[data-role="member"]')).toHaveLength(1);

		// A full reload keeps it too (per-tab, per-user storage).
		await page.reload({ waitUntil: "domcontentloaded" });
		await page.waitForSelector('[data-testid="assistant-launcher"]');
		await page.click('[data-testid="assistant-launcher"]');
		await waitForStep(page, "type");
		expect(problems).toEqual([]);
		await page.close();
	});

	it("answers a pricing question with a live plans card and no booking pickers", async () => {
		const { page, problems } = await openAssistant("en");
		await say(page, "How much are the plans?");
		await page.waitForSelector(
			'[data-testid="assistant-card-plans"] [data-plan="e2e-assistant"]',
			{ timeout: LONG_TIMEOUT }
		);
		const card = await page.$eval(
			'[data-testid="assistant-card-plans"]',
			(n) => n.textContent ?? ""
		);
		// The card's price comes from the plans API, not from the model's text.
		expect(card).toContain("100");
		expect(card).toContain("Monthly");
		expect(await page.$('[data-testid="assistant-step"]')).toBeNull();
		expect(problems).toEqual([]);
		await page.close();
	});

	it("shows a friendly error when the model times out, and keeps the controls", async () => {
		const { page } = await openAssistant("en");
		await say(page, "slow");
		await page.waitForSelector('[data-role="assistant"][data-tone="error"]', {
			timeout: LONG_TIMEOUT,
		});
		const text = await page.$eval(
			'[data-role="assistant"][data-tone="error"]',
			(n) => n.textContent
		);
		expect(text).toContain("took too long");
		await waitForStep(page, "type");
		await page.close();
	});

	it("is not offered to staff", async () => {
		const page = await freshPage(stack.browser, "en");
		await signIn(page, ADMIN.email, PASSWORD);
		expect(await page.$('[data-testid="assistant-launcher"]')).toBeNull();
		await page.close();
	});
});
