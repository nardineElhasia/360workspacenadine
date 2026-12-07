/**
 * Phase 6 integration tests on a real PostgreSQL database: QR and manual attendance,
 * smart overtime billing, attendance-correction permissions and offline synchronisation.
 * Times in the past are written directly (the API never back-dates); everything else goes
 * through the HTTP API, the jobs and the database triggers exactly as in production.
 */
import { randomUUID, webcrypto } from "node:crypto";
import { createAuth } from "@360workspacenadine/auth";
import type { Database } from "@360workspacenadine/db";
import { visits } from "@360workspacenadine/db/schema/access";
import { user } from "@360workspacenadine/db/schema/auth";
import { charges } from "@360workspacenadine/db/schema/billing";
import {
	bookings,
	type OvertimeTerms,
} from "@360workspacenadine/db/schema/bookings";
import { overtimeSessions } from "@360workspacenadine/db/schema/overtime";
import {
	auditLogs,
	notifications,
	systemSettings,
} from "@360workspacenadine/db/schema/system";
import { createGuest, resetTestDatabase } from "@360workspacenadine/db/testing";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { type ApiApp, createApp } from "../src/app";
import {
	startOvertime,
	warnExpiringBookings,
	watchOvertime,
} from "../src/jobs/handlers";
import { computeOvertime } from "../src/lib/overtime";

const TEST_DATABASE = "workspace360_attendance_test";
const ORIGIN = "http://localhost:3001";
const PASSWORD = "correct-horse-battery";
const MINUTE = 60_000;
const config = {
	// Test-only value; never used outside this throwaway database.
	BETTER_AUTH_SECRET: "test-secret-for-integration-tests-only-0123456789",
	BETTER_AUTH_URL: "http://localhost:3000",
	CORS_ORIGIN: ORIGIN,
};
/** 12 LYD per hour = 200 dirhams per minute (test tariff, not a business price). */
const RATE = 12_000;

let db: Database;
let app: ApiApp;
let counter = 0;
let admin: Account;
let receptionist: Account;
let scannerKey: string;
let simulatorKey: string;
let roomType: string;

interface Account {
	cookie: string;
	id: string;
}

interface Decision {
	eventId: number;
	reason?: string;
	result: "granted" | "denied";
	visitId?: string;
}

const ago = (minutes: number) => new Date(Date.now() - minutes * MINUTE);

function call(
	path: string,
	as: Account | null,
	method = "GET",
	body?: unknown,
	deviceKey?: string
) {
	const headers = new Headers({ Origin: ORIGIN });
	if (as) {
		headers.set("Cookie", as.cookie);
	}
	if (deviceKey) {
		headers.set("X-Device-Key", deviceKey);
	}
	if (body !== undefined) {
		headers.set("Content-Type", "application/json");
	}
	return app.request(`/api/v1${path}`, {
		body: body === undefined ? undefined : JSON.stringify(body),
		headers,
		method,
	});
}

async function json<T>(response: Response, status = 200): Promise<T> {
	expect(response.status).toBe(status);
	return (await response.json()) as T;
}

const errorCode = async (response: Response) =>
	((await response.json()) as { error: { code: string } }).error.code;

async function account(
	role: "admin" | "receptionist" | "subscriber" = "subscriber"
): Promise<Account> {
	counter += 1;
	const response = await app.request("/api/auth/sign-up/email", {
		body: JSON.stringify({
			email: `att${counter}@example.test`,
			name: `Person ${counter}`,
			password: PASSWORD,
			phone: `+21894${String(counter).padStart(7, "0")}`,
		}),
		headers: { "Content-Type": "application/json", Origin: ORIGIN },
		method: "POST",
	});
	expect(response.status).toBe(200);
	const { user: signedUp } = (await response.json()) as {
		user: { id: string };
	};
	await db
		.update(user)
		.set({ approvalStatus: "approved", role })
		.where(eq(user.id, signedUp.id));
	const cookie = response.headers
		.getSetCookie()
		.map((value) => value.split(";")[0])
		.join("; ");
	return { cookie, id: signedUp.id };
}

/** An approved subscriber with an active subscription. */
async function member() {
	const person = await account();
	counter += 1;
	const plan = await json<{ id: string }>(
		await call("/admin/plans", admin, "POST", {
			billingUnit: "month",
			code: `p-${counter}`,
			credits: [{ amount: 600, creditType: "meeting_minutes" }],
			durationDays: 30,
			nameAr: "باقة",
			nameEn: "Plan",
			priceDirham: 0,
		}),
		201
	);
	const subscription = await json<{ id: string }>(
		await call("/admin/subscriptions", admin, "POST", {
			planId: plan.id,
			userId: person.id,
		}),
		201
	);
	return { ...person, planId: plan.id, subscriptionId: subscription.id };
}

async function space(capacity = 1, typeId = roomType) {
	counter += 1;
	return (
		await json<{ id: string }>(
			await call("/admin/spaces", admin, "POST", {
				capacity,
				code: `S-${counter}`,
				nameAr: "مساحة",
				nameEn: "Space",
				spaceTypeId: typeId,
			}),
			201
		)
	).id;
}

const terms = (overrides: Partial<OvertimeTerms> = {}): OvertimeTerms => ({
	autoChargeCapDirham: null,
	graceMinutes: 0,
	maxExtensionMinutes: 120,
	noticeMinutes: 15,
	policyId: randomUUID(),
	rateDirhamPerHour: RATE,
	rounding: "half_up",
	unitMinutes: 1,
	...overrides,
});

/** A person inside the building using a space that started and ends at the given times. */
async function inUse(options: {
	endsAt: Date;
	guestId?: string;
	overtime?: OvertimeTerms | null;
	spaceId?: string;
	startsAt: Date;
	userId?: string;
}) {
	const spaceId = options.spaceId ?? (await space());
	const [booking] = await db
		.insert(bookings)
		.values({
			checkedInAt: options.startsAt,
			endsAt: options.endsAt,
			guestId: options.guestId,
			overtimeTerms:
				options.overtime === undefined ? terms() : options.overtime,
			spaceId,
			startsAt: options.startsAt,
			status: "checked_in",
			userId: options.userId,
		})
		.returning();
	const [open] = await db
		.select({ id: visits.id })
		.from(visits)
		.where(
			and(
				options.userId
					? eq(visits.userId, options.userId)
					: eq(visits.guestId, options.guestId ?? ""),
				sql`${visits.checkedOutAt} is null`
			)
		);
	if (!open) {
		await db.insert(visits).values({
			checkedInAt: options.startsAt,
			checkInMethod: "manual",
			guestId: options.guestId,
			userId: options.userId,
		});
	}
	return { booking: booking as typeof bookings.$inferSelect, spaceId };
}

const setSetting = (key: string, value: unknown) =>
	db
		.insert(systemSettings)
		.values({ key, value })
		.onConflictDoUpdate({ set: { value }, target: systemSettings.key });

const sync = (operations: unknown[], key = scannerKey) =>
	call("/reception/offline/sync", receptionist, "POST", { operations }, key);

interface SyncResult {
	duplicate: boolean;
	id: string;
	reviewReason: string | null;
	status: string;
}

async function syncOne(op: Record<string, unknown>) {
	const body = await json<{ results: SyncResult[] }>(await sync([op]));
	return body.results[0] as SyncResult;
}

const exitAt = (userId: string, occurredAt: Date) =>
	syncOne({ id: randomUUID(), kind: "exit", occurredAt, userId });

async function sessionOf(bookingId: string) {
	const [row] = await db
		.select()
		.from(overtimeSessions)
		.where(eq(overtimeSessions.bookingId, bookingId));
	return row;
}

async function chargesOf(bookingId: string) {
	return await db
		.select()
		.from(charges)
		.where(eq(charges.bookingId, bookingId));
}

const countNotifications = async (userId: string, type: string) => {
	const [row] = await db
		.select({ n: sql<number>`count(*)::int` })
		.from(notifications)
		.where(
			and(
				eq(notifications.userId, userId),
				sql`${notifications.type}::text = ${type}`
			)
		);
	return row?.n ?? 0;
};

const grant = (who: Account, permission: string) =>
	call(`/admin/staff/${who.id}/permissions/${permission}`, admin, "PUT");
const revoke = (who: Account, permission: string) =>
	call(`/admin/staff/${who.id}/permissions/${permission}`, admin, "DELETE");

/** A phone's non-extractable WebCrypto key, enrolled and approved. */
async function approvedPhone(owner: Account) {
	const keys = await webcrypto.subtle.generateKey(
		{ name: "ECDSA", namedCurve: "P-256" },
		false,
		["sign", "verify"]
	);
	const jwk = await webcrypto.subtle.exportKey("jwk", keys.publicKey);
	const device = await json<{ id: string }>(
		await call("/me/devices", owner, "POST", {
			label: "Phone",
			publicKeyJwk: { crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y },
		}),
		201
	);
	await json(
		await call(
			`/admin/devices/subscriber-devices/${device.id}/approve`,
			admin,
			"POST",
			{}
		)
	);
	let last = Date.now() - 30_000;
	const qr = async (timestamp?: number) => {
		last = timestamp ?? Math.max(Date.now(), last + 1);
		const signature = Buffer.from(
			await webcrypto.subtle.sign(
				{ hash: "SHA-256", name: "ECDSA" },
				keys.privateKey,
				new TextEncoder().encode(`360qr:${device.id}:${last}`)
			)
		).toString("base64url");
		return await call("/access/qr", owner, "POST", {
			deviceId: device.id,
			signature,
			timestamp: last,
		});
	};
	const token = async () =>
		(await json<{ token: string }>(await qr(), 201)).token;
	return { deviceId: device.id, qr, token };
}

const scan = (token: string, direction: "entry" | "exit", key = scannerKey) =>
	call("/access/scan", null, "POST", { direction, token }, key);

beforeAll(async () => {
	db = await resetTestDatabase(TEST_DATABASE);
	// A fixed UTC offset that puts "now" at local midday, so opening hours never interfere.
	const offset = new Date().getUTCHours() - 12;
	const zone = `Etc/GMT${offset >= 0 ? "+" : "-"}${Math.abs(offset)}`;
	await db
		.insert(systemSettings)
		.values([
			{ key: "timezone", value: zone },
			{ key: "openingHours", value: { end: "23:59", start: "00:00" } },
		])
		.onConflictDoUpdate({
			set: { value: sql`excluded.value` },
			target: systemSettings.key,
		});
	const auth = createAuth(config, db, [], { rateLimit: false });
	app = createApp(
		{ auth, db },
		{ corsOrigin: ORIGIN, logRequests: false, rateLimitPerMinute: 100_000 }
	);
	admin = await account("admin");
	receptionist = await account("receptionist");
	const site = await json<{ id: string }>(
		await call("/admin/devices/locations", admin, "POST", {
			code: "HQ",
			kind: "site",
			nameAr: "المقر",
			nameEn: "HQ",
		}),
		201
	);
	const point = await json<{ id: string }>(
		await call("/admin/devices/access-points", admin, "POST", {
			code: "RECEPTION",
			kind: "reception_scanner",
			locationId: site.id,
			mode: "bidirectional",
			nameAr: "الاستقبال",
			nameEn: "Reception",
		}),
		201
	);
	scannerKey = (
		await json<{ apiKey: string }>(
			await call("/admin/devices/access-devices", admin, "POST", {
				accessPointId: point.id,
				kind: "reception_scanner",
				name: "Desk scanner",
			}),
			201
		)
	).apiKey;
	simulatorKey = (
		await json<{ apiKey: string }>(
			await call("/admin/devices/access-devices", admin, "POST", {
				accessPointId: point.id,
				kind: "simulator",
				name: "Door simulator (not hardware)",
			}),
			201
		)
	).apiKey;
	counter += 1;
	roomType = (
		await json<{ id: string }>(
			await call("/admin/spaces/types", admin, "POST", {
				bookingMode: "slot",
				code: `room-${counter}`,
				consumesCredit: "meeting_minutes",
				maxMinutes: 240,
				minMinutes: 30,
				nameAr: "قاعة",
				nameEn: "Room",
				slotMinutes: 30,
			}),
			201
		)
	).id;
	await json(
		await call("/admin/overtime/policies", admin, "POST", {
			maxExtensionMinutes: 120,
			name: "Default (test tariff)",
			rateDirhamPerHour: RATE,
		}),
		201
	);
}, 60_000);

afterAll(async () => {
	await db.$client.end();
});

describe("attendance and QR", () => {
	it("enters and exits with a single-use signed QR token", async () => {
		const person = await member();
		const phone = await approvedPhone(person);
		const entry = await json<Decision>(
			await scan(await phone.token(), "entry")
		);
		expect(entry.result).toBe("granted");
		const exit = await json<Decision>(await scan(await phone.token(), "exit"));
		expect(exit).toMatchObject({ result: "granted", visitId: entry.visitId });
		const [visit] = await db
			.select()
			.from(visits)
			.where(eq(visits.id, entry.visitId as string));
		expect(visit?.checkOutMethod).toBe("qr");
	});

	it("refuses expired and reused tokens, and only one of concurrent scans wins", async () => {
		const person = await member();
		const phone = await approvedPhone(person);
		// Test-only: a 1-second lifetime, then wait it out (tokens themselves are immutable).
		await setSetting("qr.ttlSeconds", 1);
		const expired = await phone.token();
		await setSetting("qr.ttlSeconds", 30);
		await new Promise((resolve) => setTimeout(resolve, 1100));
		expect(await json<Decision>(await scan(expired, "entry"))).toMatchObject({
			reason: "token_expired",
			result: "denied",
		});
		const token = await phone.token();
		const results = await Promise.all(
			Array.from({ length: 5 }, () => scan(token, "entry"))
		);
		const decisions = await Promise.all(
			results.map((r) => r.json() as Promise<Decision>)
		);
		expect(decisions.filter((d) => d.result === "granted")).toHaveLength(1);
		expect(decisions.filter((d) => d.reason === "token_used")).toHaveLength(4);
		const [open] = await db
			.select({ n: sql<number>`count(*)::int` })
			.from(visits)
			.where(and(eq(visits.userId, person.id), sql`checked_out_at is null`));
		expect(open?.n).toBe(1);
	});

	it("refuses unapproved and revoked phones, unknown scanners and a skewed phone clock", async () => {
		const person = await member();
		const keys = await webcrypto.subtle.generateKey(
			{ name: "ECDSA", namedCurve: "P-256" },
			false,
			["sign"]
		);
		const jwk = await webcrypto.subtle.exportKey("jwk", keys.publicKey);
		const pending = await json<{ id: string }>(
			await call("/me/devices", person, "POST", {
				label: "Pending",
				publicKeyJwk: { crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y },
			}),
			201
		);
		const pendingQr = await call("/access/qr", person, "POST", {
			deviceId: pending.id,
			signature: "AAAA",
			timestamp: Date.now(),
		});
		expect(pendingQr.status).toBe(403);

		const other = await member();
		const phone = await approvedPhone(other);
		// The phone's clock is 5 minutes off: the server clock decides.
		expect((await phone.qr(Date.now() - 5 * MINUTE)).status).toBe(401);
		const token = await phone.token();
		await json(
			await call(
				`/admin/devices/subscriber-devices/${phone.deviceId}/revoke`,
				admin,
				"POST",
				{ reason: "phone lost" }
			)
		);
		expect(await json<Decision>(await scan(token, "entry"))).toMatchObject({
			reason: "device_revoked",
			result: "denied",
		});
		expect((await phone.qr()).status).toBe(403);
		expect((await scan(token, "entry", "not-a-device-key")).status).toBe(401);
	});

	it("denies entry on a suspended subscription but never blocks the exit", async () => {
		const person = await member();
		const enter = () =>
			call("/reception/entry", receptionist, "POST", { userId: person.id });
		expect((await json<Decision>(await enter())).result).toBe("granted");
		await json(
			await call(
				`/admin/subscriptions/${person.subscriptionId}/suspend`,
				admin,
				"POST",
				{ reason: "test suspension" }
			)
		);
		const exit = await json<Decision>(
			await call("/reception/exit", receptionist, "POST", { userId: person.id })
		);
		expect(exit.result).toBe("granted");
		expect(await json<Decision>(await enter())).toMatchObject({
			reason: "subscription_inactive",
			result: "denied",
		});
	});

	it("records manual attendance, refuses a second open visit and an exit without a visit", async () => {
		const person = await member();
		const enter = () =>
			call("/reception/entry", receptionist, "POST", { userId: person.id });
		const first = await json<Decision>(await enter());
		expect(first.result).toBe("granted");
		expect(await json<Decision>(await enter())).toMatchObject({
			reason: "already_inside",
			result: "denied",
		});
		const [audit] = await db
			.select()
			.from(auditLogs)
			.where(
				and(
					eq(auditLogs.action, "access.manual_entry"),
					eq(auditLogs.actorId, receptionist.id)
				)
			)
			.limit(1);
		expect(audit).toBeDefined();
		await json(
			await call("/reception/exit", receptionist, "POST", { userId: person.id })
		);
		expect(
			await json<Decision>(
				await call("/reception/exit", receptionist, "POST", {
					userId: person.id,
				})
			)
		).toMatchObject({ reason: "no_open_visit", result: "denied" });
		const subscriber = await account();
		expect(
			(
				await call("/reception/entry", subscriber, "POST", {
					userId: person.id,
				})
			).status
		).toBe(403);
	});

	it("never lets a simulator claim that a physical door opened", async () => {
		const person = await member();
		const phone = await approvedPhone(person);
		const decision = await json<Decision>(
			await scan(await phone.token(), "entry", simulatorKey)
		);
		expect(decision.result).toBe("granted");
		const confirm = await call(
			`/access/events/${decision.eventId}/door-confirmed`,
			null,
			"POST",
			undefined,
			simulatorKey
		);
		expect(confirm.status).toBe(409);
	});
});

describe("smart overtime billing", () => {
	it("freezes the approved tariff at booking time and quotes it before booking", async () => {
		const person = await member();
		const room = await space();
		const quote = await json<{ terms: OvertimeTerms }>(
			await call(`/spaces/${room}/overtime-terms`, person)
		);
		expect(quote.terms.rateDirhamPerHour).toBe(RATE);
		const start = new Date(Math.ceil(Date.now() / (30 * MINUTE)) * 30 * MINUTE);
		const booking = await json<{ id: string }>(
			await call("/bookings", person, "POST", {
				endsAt: new Date(start.getTime() + 60 * MINUTE).toISOString(),
				spaceId: room,
				startsAt: start.toISOString(),
			}),
			201
		);
		const policies = await json<{ items: { id: string }[] }>(
			await call("/admin/overtime/policies", admin)
		);
		const policyId = policies.items[0]?.id as string;
		await json(
			await call(`/admin/overtime/policies/${policyId}`, admin, "PATCH", {
				rateDirhamPerHour: RATE * 2,
			})
		);
		const [row] = await db
			.select({ terms: bookings.overtimeTerms })
			.from(bookings)
			.where(eq(bookings.id, booking.id));
		expect(row?.terms?.rateDirhamPerHour).toBe(RATE);
		const changed = await json<{ terms: OvertimeTerms }>(
			await call(`/spaces/${room}/overtime-terms`, person)
		);
		expect(changed.terms.rateDirhamPerHour).toBe(RATE * 2);
		await call(`/admin/overtime/policies/${policyId}`, admin, "PATCH", {
			rateDirhamPerHour: RATE,
		});
		const frozen = await db
			.execute(
				sql`update bookings set overtime_terms = '{}'::jsonb where id = ${booking.id}`
			)
			.then(
				() => null,
				(error: { cause?: { constraint?: string } }) => error.cause?.constraint
			);
		expect(frozen).toBe("bookings_immutable_owner");
	});

	it("bills nothing when leaving before the end or exactly at it", async () => {
		const early = await member();
		const before = await inUse({
			endsAt: new Date(Date.now() + 20 * MINUTE),
			startsAt: ago(40),
			userId: early.id,
		});
		await json(
			await call("/reception/exit", receptionist, "POST", { userId: early.id })
		);
		expect(await sessionOf(before.booking.id)).toBeUndefined();
		expect(await chargesOf(before.booking.id)).toHaveLength(0);

		const onTime = await member();
		const exact = await inUse({
			endsAt: ago(10),
			startsAt: ago(70),
			userId: onTime.id,
		});
		expect((await exitAt(onTime.id, exact.booking.endsAt)).status).toBe(
			"applied"
		);
		expect(await chargesOf(exact.booking.id)).toHaveLength(0);
		const [completed] = await db
			.select({ status: bookings.status })
			.from(bookings)
			.where(eq(bookings.id, exact.booking.id));
		expect(completed?.status).toBe("completed");
	});

	it("sends the advance notice once per approved end time", async () => {
		const person = await member();
		const { booking } = await inUse({
			endsAt: new Date(Date.now() + 10 * MINUTE),
			startsAt: ago(50),
			userId: person.id,
		});
		await warnExpiringBookings(db);
		await warnExpiringBookings(db);
		expect(await countNotifications(person.id, "booking_expiring")).toBe(1);
		await json(
			await call(`/bookings/${booking.id}/extend`, person, "POST", {
				minutes: 30,
			})
		);
		// The new end is more than 15 minutes away: no new notice yet, and never a duplicate.
		await warnExpiringBookings(db);
		expect(await countNotifications(person.id, "booking_expiring")).toBe(1);
		const [notice] = await db
			.select({ data: notifications.data })
			.from(notifications)
			.where(eq(notifications.userId, person.id));
		expect(notice?.data).toMatchObject({
			overtime: true,
			rateDirhamPerHour: RATE,
		});
	});

	it("bills per minute from the original end, once, and notifies the person", async () => {
		const person = await member();
		const { booking } = await inUse({
			endsAt: ago(30),
			startsAt: ago(90),
			userId: person.id,
		});
		await startOvertime(db);
		await startOvertime(db);
		expect(await countNotifications(person.id, "overtime_started")).toBe(1);
		const live = await json<{
			bookings: { overtime: { billableMinutes: number } }[];
			serverTime: string;
		}>(await call("/me/attendance", person));
		expect(live.serverTime).toBeDefined();
		expect(live.bookings[0]?.overtime.billableMinutes).toBeGreaterThanOrEqual(
			30
		);
		// Exit approved at end + 25 min: 25 × 200 = 5 000 dirhams (5.000 LYD).
		await exitAt(person.id, new Date(booking.endsAt.getTime() + 25 * MINUTE));
		const session = await sessionOf(booking.id);
		expect(session).toMatchObject({
			amountDirham: 5000,
			billableMinutes: 25,
			endReason: "exit",
			status: "closed",
		});
		const [charge] = await chargesOf(booking.id);
		expect(charge?.amountDirham).toBe(5000);
		expect(await countNotifications(person.id, "overtime_ended")).toBe(1);
	});

	it("applies billing units, grace and rounding with exact dirham precision", () => {
		const end = new Date("2026-12-07T10:00:00Z");
		const plus = (minutes: number) =>
			new Date(end.getTime() + minutes * MINUTE);
		const fifteen = terms({ unitMinutes: 15 });
		expect(computeOvertime(fifteen, end, end, plus(16))).toMatchObject({
			billableMinutes: 30,
			estimatedAmountDirham: 6000,
		});
		expect(
			computeOvertime(terms({ unitMinutes: 5 }), end, end, plus(1))
				.billableMinutes
		).toBe(5);
		const graceStart = plus(10);
		expect(
			computeOvertime(terms({ graceMinutes: 10 }), end, graceStart, plus(8))
				.estimatedAmountDirham
		).toBe(0);
		expect(
			computeOvertime(terms({ graceMinutes: 10 }), end, graceStart, plus(25))
				.estimatedAmountDirham
		).toBe(3000);
		// 7 minutes at 10 LYD/hour = 1 166.67 dirhams.
		const odd = (rounding: OvertimeTerms["rounding"]) =>
			computeOvertime(
				terms({ rateDirhamPerHour: 10_000, rounding }),
				end,
				end,
				plus(7)
			).estimatedAmountDirham;
		expect([odd("half_up"), odd("up"), odd("down")]).toEqual([
			1167, 1167, 1166,
		]);
		expect(
			computeOvertime(terms(), end, end, new Date(end.getTime() + 1))
				.billableMinutes
		).toBe(1);
	});

	it("keeps billing correct across a server restart and repeated page loads", async () => {
		const person = await member();
		const { booking } = await inUse({
			endsAt: ago(20),
			startsAt: ago(80),
			userId: person.id,
		});
		await startOvertime(db);
		const first = await sessionOf(booking.id);
		// A fresh process: new app instance, same database; the session is not recreated.
		const restarted = createApp(
			{ auth: createAuth(config, db, [], { rateLimit: false }), db },
			{ corsOrigin: ORIGIN, logRequests: false, rateLimitPerMinute: 100_000 }
		);
		await startOvertime(db);
		expect((await sessionOf(booking.id))?.id).toBe(first?.id);
		const load = async (target: ApiApp) =>
			(await (
				await target.request("/api/v1/me/attendance", {
					headers: {
						Cookie: person.cookie,
						Date: "Thu, 01 Jan 1970 00:00:00 GMT",
						Origin: ORIGIN,
					},
				})
			).json()) as { bookings: { overtime: { billableMinutes: number } }[] };
		const a = await load(app);
		const b = await load(restarted);
		const minutes = [a, b].map((r) => r.bookings[0]?.overtime.billableMinutes);
		expect(minutes[0]).toBeGreaterThanOrEqual(20);
		expect(minutes[1]).toBeGreaterThanOrEqual(minutes[0] as number);
	});

	it("flags an unauthorized overstay when the space is booked next and refuses the extension", async () => {
		const person = await member();
		const next = await member();
		const { booking, spaceId } = await inUse({
			endsAt: ago(5),
			startsAt: ago(65),
			userId: person.id,
		});
		await db.insert(bookings).values({
			endsAt: new Date(Date.now() + 55 * MINUTE),
			spaceId,
			startsAt: ago(5),
			userId: next.id,
		});
		const extend = await call(
			`/bookings/${booking.id}/extend`,
			person,
			"POST",
			{
				minutes: 30,
			}
		);
		expect(await errorCode(extend)).toBe("BOOKING_CAPACITY");
		await startOvertime(db);
		await watchOvertime(db);
		await watchOvertime(db);
		expect((await sessionOf(booking.id))?.unauthorizedSince).not.toBeNull();
		expect(await countNotifications(person.id, "overtime_vacate")).toBe(1);
		expect(await countNotifications(receptionist.id, "reception_alert")).toBe(
			1
		);
		const board = await json<{
			overtime: { bookingId: string; estimatedAmountDirham: number | null }[];
		}>(await call("/reception/occupancy", receptionist));
		const row = board.overtime.find((o) => o.bookingId === booking.id);
		expect(row?.estimatedAmountDirham).toBeNull();
		await json(
			await call(
				`/reception/bookings/${booking.id}/vacate`,
				receptionist,
				"POST"
			)
		);
		expect((await sessionOf(booking.id))?.endReason).toBe("staff");
	});

	it("grants exactly one of two concurrent extensions into the last free place", async () => {
		const [a, b, c] = await Promise.all([member(), member(), member()]);
		const room = await space(2);
		const first = await inUse({
			endsAt: new Date(Date.now() + 5 * MINUTE),
			spaceId: room,
			startsAt: ago(55),
			userId: a.id,
		});
		const second = await inUse({
			endsAt: new Date(Date.now() + 5 * MINUTE),
			spaceId: room,
			startsAt: ago(55),
			userId: b.id,
		});
		await db.insert(bookings).values({
			endsAt: new Date(Date.now() + 65 * MINUTE),
			spaceId: room,
			startsAt: new Date(Date.now() + 5 * MINUTE),
			userId: c.id,
		});
		const results = await Promise.all([
			call(`/bookings/${first.booking.id}/extend`, a, "POST", { minutes: 30 }),
			call(`/bookings/${second.booking.id}/extend`, b, "POST", { minutes: 30 }),
		]);
		expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
	});

	it("closes concurrent check-outs once and never creates a second receivable", async () => {
		const person = await member();
		const { booking } = await inUse({
			endsAt: ago(15),
			startsAt: ago(75),
			userId: person.id,
		});
		const results = await Promise.all([
			call(`/bookings/${booking.id}/check-out`, person, "POST"),
			call(`/bookings/${booking.id}/check-out`, person, "POST"),
			call("/reception/exit", receptionist, "POST", { userId: person.id }),
		]);
		expect(results.filter((r) => r.status === 200).length).toBeGreaterThan(0);
		expect(await chargesOf(booking.id)).toHaveLength(1);
		const duplicate = await db
			.insert(charges)
			.values({
				amountDirham: 1,
				description: "duplicate attempt",
				kind: "overtime",
				overtimeSessionId: (await sessionOf(booking.id))?.id,
				userId: person.id,
			})
			.then(
				() => null,
				(error: { cause?: { constraint?: string } }) => error.cause?.constraint
			);
		expect(duplicate).toBe("charges_overtime_session_id_key");
	});

	it("stops at the auto-charge cap and holds the charge for review", async () => {
		const person = await member();
		const { booking } = await inUse({
			endsAt: ago(40),
			overtime: terms({ autoChargeCapDirham: 3000 }),
			startsAt: ago(100),
			userId: person.id,
		});
		await startOvertime(db);
		await watchOvertime(db);
		const session = await sessionOf(booking.id);
		expect(session).toMatchObject({
			amountDirham: 3000,
			endReason: "cap",
			status: "review",
		});
		const [charge] = await chargesOf(booking.id);
		expect(charge?.requiresReview).toBe(true);
		await grant(receptionist, "payment.record");
		const blocked = await call(
			`/admin/charges/${charge?.id}/payments`,
			receptionist,
			"POST",
			{ amountDirham: 3000, method: "cash" }
		);
		expect(blocked.status).toBe(409);
		expect(
			(await call(`/admin/charges/${charge?.id}/approve`, receptionist, "POST"))
				.status
		).toBe(403);
		await json(
			await call(`/admin/charges/${charge?.id}/approve`, admin, "POST")
		);
		await json(
			await call(
				`/admin/charges/${charge?.id}/payments`,
				receptionist,
				"POST",
				{
					amountDirham: 3000,
					method: "cash",
				}
			),
			201
		);
		await revoke(receptionist, "payment.record");
	});

	it("takes partial and full payments within the balance and keeps due apart from paid", async () => {
		const person = await member();
		const { booking } = await inUse({
			endsAt: ago(30),
			startsAt: ago(90),
			userId: person.id,
		});
		await exitAt(person.id, new Date(booking.endsAt.getTime() + 25 * MINUTE));
		const [charge] = await chargesOf(booking.id);
		const pay = (amountDirham: number, kind = "payments") =>
			call(`/admin/charges/${charge?.id}/${kind}`, receptionist, "POST", {
				amountDirham,
				method: "cash",
			});
		expect((await pay(2000)).status).toBe(403);
		await grant(receptionist, "payment.installment");
		await json(await pay(2000), 201);
		expect((await pay(3000)).status).toBe(403);
		await grant(receptionist, "payment.record");
		expect(await errorCode(await pay(3001))).toBe("CONFLICT");
		const settled = await json<{ dueDirham: number; paidDirham: number }>(
			await pay(3000),
			201
		);
		expect(settled).toMatchObject({ dueDirham: 5000, paidDirham: 5000 });
		expect(await countNotifications(person.id, "payment_received")).toBe(2);
		expect((await pay(100, "refunds")).status).toBe(403);
		const mine = await json<{ items: { id: string }[] }>(
			await call("/me/charges", person)
		);
		expect(mine.items.map((i) => i.id)).toContain(charge?.id);
		const stranger = await member();
		expect((await call(`/me/charges/${charge?.id}`, stranger)).status).toBe(
			404
		);
		await revoke(receptionist, "payment.installment");
		await revoke(receptionist, "payment.record");
	});

	it("prices guests from the administrator's policy and bills their overtime", async () => {
		const guestId = await createGuest(db);
		const { booking } = await inUse({
			endsAt: ago(20),
			guestId,
			startsAt: ago(80),
		});
		await syncOne({
			guestId,
			id: randomUUID(),
			kind: "exit",
			occurredAt: new Date(booking.endsAt.getTime() + 10 * MINUTE),
		});
		const [charge] = await chargesOf(booking.id);
		expect(charge).toMatchObject({ amountDirham: 2000, guestId });
	});
});

describe("attendance correction permissions", () => {
	async function closedOvertime() {
		const person = await member();
		const { booking } = await inUse({
			endsAt: ago(40),
			startsAt: ago(100),
			userId: person.id,
		});
		await exitAt(person.id, new Date(booking.endsAt.getTime() + 30 * MINUTE));
		return { booking, person };
	}

	const correct = (as: Account, body: Record<string, unknown>) =>
		call("/reception/attendance/corrections", as, "POST", body);

	it("is off by default, granted and revoked by the admin, and needs a reason", async () => {
		const { booking } = await closedOvertime();
		const body = {
			field: "checked_out_at",
			reason: "left earlier, confirmed by camera",
			target: "booking",
			targetId: booking.id,
			value: new Date(booking.endsAt.getTime() + 10 * MINUTE).toISOString(),
		};
		expect((await correct(receptionist, body)).status).toBe(403);
		await grant(receptionist, "attendance.correct_exit");
		expect((await correct(receptionist, { ...body, reason: "" })).status).toBe(
			400
		);
		expect(
			(await correct(receptionist, { ...body, field: "checked_in_at" })).status
		).toBe(403);
		const result = await json<{
			correction: { financialDeltaDirham: number; oldValue: string };
			financialPending: boolean;
		}>(await correct(receptionist, body), 201);
		// 30 → 10 minutes: −4 000 dirhams, waiting for someone with charge.adjust.
		expect(result.correction.financialDeltaDirham).toBe(-4000);
		expect(result.financialPending).toBe(true);
		expect(result.correction.oldValue).toBeDefined();
		const [charge] = await chargesOf(booking.id);
		const before = await json<{ dueDirham: number }>(
			await call(`/admin/charges/${charge?.id}`, admin)
		);
		expect(before.dueDirham).toBe(6000);
		const pending = await json<{ items: { id: number }[] }>(
			await call("/reception/attendance/corrections/pending-financial", admin)
		);
		const id = pending.items.at(-1)?.id;
		await json(
			await call(
				`/reception/attendance/corrections/${id}/apply-financial`,
				admin,
				"POST"
			)
		);
		expect(
			(
				await call(
					`/reception/attendance/corrections/${id}/apply-financial`,
					admin,
					"POST"
				)
			).status
		).toBe(409);
		const after = await json<{ dueDirham: number }>(
			await call(`/admin/charges/${charge?.id}`, admin)
		);
		expect(after.dueDirham).toBe(2000);
		await revoke(receptionist, "attendance.correct_exit");
		expect((await correct(receptionist, body)).status).toBe(403);
		const history = await db
			.select()
			.from(auditLogs)
			.where(eq(auditLogs.entityId, booking.id));
		expect(history.map((h) => h.action)).toContain("attendance.correct");
	});

	it("refuses edits that bypass a correction and any escalation to financial rights", async () => {
		const { booking } = await closedOvertime();
		const bypass = await db
			.update(bookings)
			.set({ checkedOutAt: new Date() })
			.where(eq(bookings.id, booking.id))
			.then(
				() => null,
				(error: { cause?: { constraint?: string } }) => error.cause?.constraint
			);
		expect(bypass).toBe("attendance_correction_required");
		const deleted = await db
			.execute(sql`delete from attendance_corrections`)
			.then(
				() => null,
				(error: { cause?: { code?: string } }) => error.cause?.code
			);
		expect(deleted).not.toBeNull();
		await grant(receptionist, "attendance.correct_exit");
		expect(
			(
				await call(
					`/admin/staff/${receptionist.id}/permissions/charge.adjust`,
					receptionist,
					"PUT"
				)
			).status
		).toBe(403);
		expect((await call("/admin/charges", receptionist)).status).toBe(403);
		const subscriber = await account();
		expect(
			(
				await correct(subscriber, {
					field: "checked_out_at",
					reason: "trying",
					target: "booking",
					targetId: booking.id,
					value: new Date().toISOString(),
				})
			).status
		).toBe(403);
		await revoke(receptionist, "attendance.correct_exit");
	});
});

describe("offline reception queue", () => {
	it("applies an offline entry and exit after reconnecting, idempotently", async () => {
		// A walk-in guest with a booking today (members' subscriptions in these tests start now).
		const guestId = await createGuest(db);
		await db.insert(bookings).values({
			endsAt: new Date(Date.now() + 60 * MINUTE),
			guestId,
			overtimeTerms: null,
			spaceId: await space(),
			startsAt: ago(60),
		});
		const entry = {
			guestId,
			id: randomUUID(),
			kind: "entry",
			occurredAt: ago(30),
		};
		const exit = {
			guestId,
			id: randomUUID(),
			kind: "exit",
			occurredAt: ago(10),
		};
		const first = await json<{ results: SyncResult[] }>(
			await sync([entry, exit])
		);
		expect(first.results.map((r) => [r.status, r.reviewReason])).toEqual([
			["applied", null],
			["applied", null],
		]);
		// The device and the server restart, and the device re-sends its whole queue.
		const again = await json<{ results: SyncResult[] }>(
			await sync([entry, exit])
		);
		expect(again.results.every((r) => r.duplicate)).toBe(true);
		const rows = await db
			.select()
			.from(visits)
			.where(eq(visits.guestId, guestId));
		expect(rows).toHaveLength(1);
		expect(rows[0]?.checkedInAt.getTime()).toBe(entry.occurredAt.getTime());
		expect(rows[0]?.checkedOutAt?.getTime()).toBe(exit.occurredAt.getTime());
		const reused = await sync([{ ...entry, kind: "exit" }]);
		expect(reused.status).toBe(409);
	});

	it("sends conflicts and wrong device clocks to review, and resolves them once", async () => {
		const person = await member();
		await json(
			await call("/reception/entry", receptionist, "POST", {
				userId: person.id,
			})
		);
		const conflict = await syncOne({
			id: randomUUID(),
			kind: "entry",
			occurredAt: ago(5),
			userId: person.id,
		});
		expect(conflict).toMatchObject({
			reviewReason: "already_inside",
			status: "review",
		});
		const future = await syncOne({
			id: randomUUID(),
			kind: "exit",
			occurredAt: new Date(Date.now() + 60 * MINUTE),
			userId: person.id,
		});
		expect(future.reviewReason).toBe("occurred_in_future");
		const old = await syncOne({
			id: randomUUID(),
			kind: "exit",
			occurredAt: ago(60 * 72),
			userId: person.id,
		});
		expect(old.reviewReason).toBe("too_old");
		const resolve = (as: Account, action: string) =>
			call(`/reception/offline/${conflict.id}/resolve`, as, "POST", {
				action,
				resolution: "duplicate of the online entry",
			});
		expect((await resolve(receptionist, "reject")).status).toBe(403);
		await grant(receptionist, "attendance.review");
		await json(await resolve(receptionist, "reject"));
		expect((await resolve(receptionist, "reject")).status).toBe(409);
		await revoke(receptionist, "attendance.review");
	});

	it("stops overtime at the approved offline exit time, not at the late sync time", async () => {
		const person = await member();
		const { booking } = await inUse({
			endsAt: ago(50),
			startsAt: ago(110),
			userId: person.id,
		});
		await startOvertime(db);
		// The person left 10 minutes after the end; the device reconnected 40 minutes later.
		await exitAt(person.id, new Date(booking.endsAt.getTime() + 10 * MINUTE));
		expect(await sessionOf(booking.id)).toMatchObject({
			amountDirham: 2000,
			billableMinutes: 10,
		});
	});

	it("accepts uploads only from an approved reception device with a staff session", async () => {
		const person = await member();
		const op = {
			id: randomUUID(),
			kind: "entry",
			occurredAt: ago(1),
			userId: person.id,
		};
		expect((await sync([op], simulatorKey)).status).toBe(403);
		expect((await sync([op], "unknown-key")).status).toBe(401);
		const anonymous = await call(
			"/reception/offline/sync",
			null,
			"POST",
			{ operations: [op] },
			scannerKey
		);
		expect(anonymous.status).toBe(401);
	});
});
