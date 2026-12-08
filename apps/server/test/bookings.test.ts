import { createAuth } from "@360workspacenadine/auth";
import type { Database } from "@360workspacenadine/db";
import { user } from "@360workspacenadine/db/schema/auth";
import {
	charges,
	creditLedger,
	payments,
} from "@360workspacenadine/db/schema/billing";
import { bookings } from "@360workspacenadine/db/schema/bookings";
import { resetTestDatabase, testName } from "@360workspacenadine/db/testing";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { type ApiApp, createApp } from "../src/app";
import { DAY_MS, localDate, localToUtc } from "../src/lib/time";

const TEST_DATABASE = "workspace360_bookings_test";
const ORIGIN = "http://localhost:3001";
const PASSWORD = "correct-horse-battery";
const TZ = "Africa/Tripoli";
const HOUR = 60;
const config = {
	// Test-only value; never used outside this throwaway database.
	BETTER_AUTH_SECRET: "test-secret-for-integration-tests-only-0123456789",
	BETTER_AUTH_URL: "http://localhost:3000",
	CORS_ORIGIN: ORIGIN,
};

let db: Database;
let app: ApiApp;
let counter = 0;
let admin: Account;
let receptionist: Account;
let roomType: string;
let deskType: string;

interface Account {
	cookie: string;
	id: string;
}

interface BookingBody {
	creditRestored?: number;
	id: string;
	rescheduledFromId: string | null;
	status: string;
}

/** Local business date `days` ahead (Tripoli), so tests never depend on the time of day. */
const dayAhead = (days: number) =>
	localDate(new Date(Date.now() + days * DAY_MS), TZ);
const at = (days: number, hour: number, minute = 0) =>
	localToUtc(dayAhead(days), hour * HOUR + minute, TZ).toISOString();

function call(
	path: string,
	as: Account | null,
	method = "GET",
	body?: unknown
) {
	const headers = new Headers({ Origin: ORIGIN });
	if (as) {
		headers.set("Cookie", as.cookie);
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

const errorCode = async (response: Response) =>
	((await response.json()) as { error: { code: string } }).error.code;

async function account(
	role: "admin" | "receptionist" | "subscriber" = "subscriber",
	approval: "pending" | "approved" = "approved"
): Promise<Account> {
	counter += 1;
	const response = await app.request("/api/auth/sign-up/email", {
		body: JSON.stringify({
			email: `book${counter}@example.test`,
			name: testName("Booker", counter),
			password: PASSWORD,
			phone: `+21893${String(counter).padStart(7, "0")}`,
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
		.set({ approvalStatus: approval, role })
		.where(eq(user.id, signedUp.id));
	const cookie = response.headers
		.getSetCookie()
		.map((value) => value.split(";")[0])
		.join("; ");
	return { cookie, id: signedUp.id };
}

async function created<T>(response: Response): Promise<T> {
	expect(response.status).toBe(201);
	return (await response.json()) as T;
}

async function spaceType(body: Record<string, unknown>) {
	counter += 1;
	return (
		await created<{ id: string }>(
			await call("/admin/spaces/types", admin, "POST", {
				code: `type-${counter}`,
				nameAr: "نوع",
				nameEn: "Type",
				...body,
			})
		)
	).id;
}

async function space(typeId: string, capacity = 1) {
	counter += 1;
	return (
		await created<{ id: string }>(
			await call("/admin/spaces", admin, "POST", {
				capacity,
				code: `S-${counter}`,
				nameAr: "مساحة",
				nameEn: "Space",
				spaceTypeId: typeId,
			})
		)
	).id;
}

/** An approved subscriber with an active, paid subscription. */
async function member(plan: Record<string, unknown> = {}) {
	const person = await account();
	counter += 1;
	const { id: planId } = await created<{ id: string }>(
		await call("/admin/plans", admin, "POST", {
			billingUnit: "month",
			code: `p-${counter}`,
			credits: [{ amount: 300, creditType: "meeting_minutes" }],
			durationDays: 30,
			nameAr: "باقة",
			nameEn: "Plan",
			priceDirham: 0,
			...plan,
		})
	);
	const subscription = await created<{ id: string; status: string }>(
		await call("/admin/subscriptions", admin, "POST", {
			planId,
			userId: person.id,
		})
	);
	expect(subscription.status).toBe("active");
	return { ...person, subscriptionId: subscription.id };
}

async function minutesLeft(subscriptionId: string) {
	const [row] = await db
		.select({ n: sql<number>`coalesce(sum(${creditLedger.delta}), 0)::int` })
		.from(creditLedger)
		.where(eq(creditLedger.subscriptionId, subscriptionId));
	return row?.n ?? 0;
}

const bookRoom = (
	as: Account,
	spaceId: string,
	startsAt: string,
	endsAt: string
) => call("/bookings", as, "POST", { endsAt, spaceId, startsAt });

beforeAll(async () => {
	db = await resetTestDatabase(TEST_DATABASE);
	const auth = createAuth(config, db, [], { rateLimit: false });
	app = createApp(
		{ auth, db },
		{ corsOrigin: ORIGIN, logRequests: false, rateLimitPerMinute: 100_000 }
	);
	admin = await account("admin");
	receptionist = await account("receptionist");
	roomType = await spaceType({
		bookingMode: "slot",
		cancellationDeadlineMinutes: 120,
		consumesCredit: "meeting_minutes",
		maxAdvanceDays: 30,
		maxMinutes: 240,
		minMinutes: 30,
		slotMinutes: 30,
	});
	deskType = await spaceType({ bookingMode: "daily" });
});

afterAll(async () => {
	await db.$client.end();
});

describe("spaces and availability", () => {
	it("lets only admins manage spaces and validates schedules", async () => {
		const subscriber = await account();
		expect((await call("/spaces", subscriber)).status).toBe(200);
		const body = { code: "x", nameAr: "س", nameEn: "X" };
		expect(
			(
				await call("/admin/spaces/types", receptionist, "POST", {
					...body,
					bookingMode: "daily",
				})
			).status
		).toBe(403);
		const noSlot = await call("/admin/spaces/types", admin, "POST", {
			...body,
			bookingMode: "slot",
		});
		expect(noSlot.status).toBe(400);
	});

	it("shows free places per slot from the same rule the database enforces", async () => {
		const room = await space(roomType, 2);
		const desk = await space(deskType, 3);
		const booker = await member();
		await created(await bookRoom(booker, room, at(1, 10), at(1, 11)));
		const response = await call(
			`/spaces/availability?date=${dayAhead(1)}`,
			booker
		);
		const { spaces } = (await response.json()) as {
			spaces: {
				id: string;
				slots: { free: number; startsAt: string }[];
			}[];
		};
		const roomSlots = spaces.find((item) => item.id === room)?.slots ?? [];
		expect(roomSlots).toHaveLength(28);
		const free = (iso: string) =>
			roomSlots.find((slot) => new Date(slot.startsAt).toISOString() === iso)
				?.free;
		expect(free(at(1, 10))).toBe(1);
		expect(free(at(1, 10, 30))).toBe(1);
		expect(free(at(1, 11))).toBe(2);
		expect(spaces.find((item) => item.id === desk)?.slots).toHaveLength(1);
	});

	it("refuses capacity reductions below future bookings", async () => {
		const room = await space(roomType, 2);
		const [a, b] = [await member(), await member()];
		for (const who of [a, b]) {
			// biome-ignore lint/performance/noAwaitInLoops: sequential setup.
			await created(await bookRoom(who, room, at(2, 9), at(2, 10)));
		}
		const shrink = await call(`/admin/spaces/${room}`, admin, "PATCH", {
			capacity: 1,
		});
		expect(shrink.status).toBe(409);
	});
});

describe("member bookings", () => {
	it("charges meeting minutes and enforces the schedule", async () => {
		const room = await space(roomType);
		const booker = await member();
		await created(await bookRoom(booker, room, at(3, 9), at(3, 10)));
		expect(await minutesLeft(booker.subscriptionId)).toBe(240);

		const cases: [string, string][] = [
			[at(3, 12, 10), at(3, 12, 40)], // not on a slot boundary
			[at(3, 7), at(3, 8)], // before opening
			[at(3, 12), at(3, 17)], // longer than 240 minutes
			[at(-1, 12), at(-1, 13)], // in the past
			[at(40, 12), at(40, 13)], // beyond the advance window
		];
		for (const [startsAt, endsAt] of cases) {
			// biome-ignore lint/performance/noAwaitInLoops: sequential assertions.
			const response = await bookRoom(booker, room, startsAt, endsAt);
			expect(response.status).toBe(400);
			expect(await errorCode(response)).toBe("BOOKING_RULE");
		}
		const pending = await account("subscriber", "pending");
		expect((await bookRoom(pending, room, at(3, 12), at(3, 13))).status).toBe(
			403
		);
		const unsubscribed = await account();
		const none = await bookRoom(unsubscribed, room, at(3, 12), at(3, 13));
		expect(none.status).toBe(409);
		expect(await errorCode(none)).toBe("NO_ACTIVE_SUBSCRIPTION");
	});

	it("gives the last place to exactly one of 10 simultaneous requests (Day 09)", async () => {
		const room = await space(roomType);
		const people = await Promise.all(
			Array.from({ length: 10 }, () => member())
		);
		const responses = await Promise.all(
			people.map((who) => bookRoom(who, room, at(4, 14), at(4, 15)))
		);
		const statuses = responses.map((response) => response.status);
		expect(statuses.filter((status) => status === 201)).toHaveLength(1);
		expect(statuses.filter((status) => status === 409)).toHaveLength(9);
		const refused = responses.filter((response) => response.status === 409);
		const codes = await Promise.all(
			refused.map((response) => errorCode(response))
		);
		expect(new Set(codes)).toEqual(new Set(["BOOKING_CAPACITY"]));
		// Capacity is never exceeded: one booking row for the slot.
		const [stored] = await db
			.select({ n: sql<number>`count(*)::int` })
			.from(bookings)
			.where(eq(bookings.spaceId, room));
		expect(stored?.n).toBe(1);
		// Credit is deducted once, only for the winner.
		const charged = await Promise.all(
			people.map((who) => minutesLeft(who.subscriptionId))
		);
		expect(charged.filter((left) => left === 240)).toHaveLength(1);
		expect(charged.filter((left) => left === 300)).toHaveLength(9);
		const [usage] = await db
			.select({ n: sql<number>`count(*)::int` })
			.from(creditLedger)
			.where(
				and(
					eq(creditLedger.reason, "usage"),
					sql`${creditLedger.subscriptionId} in (${sql.join(
						people.map((who) => sql`${who.subscriptionId}`),
						sql`, `
					)})`
				)
			);
		expect(usage?.n).toBe(1);
	});

	it("refuses overlaps of the same type but allows a desk and a room", async () => {
		const [roomA, roomB] = [await space(roomType), await space(roomType)];
		const desk = await space(deskType, 5);
		const booker = await member();
		await created(await bookRoom(booker, roomA, at(5, 10), at(5, 11)));
		const overlap = await bookRoom(booker, roomB, at(5, 10, 30), at(5, 11, 30));
		expect(overlap.status).toBe(409);
		expect(await errorCode(overlap)).toBe("BOOKING_OVERLAP");
		await created(
			await call("/bookings", booker, "POST", {
				date: dayAhead(5),
				spaceId: desk,
			})
		);
	});

	it("applies plan limits and refuses bookings without enough credit atomically", async () => {
		const room = await space(roomType, 5);
		const limited = await member({ maxActiveBookings: 1 });
		await created(await bookRoom(limited, room, at(6, 9), at(6, 10)));
		const second = await bookRoom(limited, room, at(6, 12), at(6, 13));
		expect(await errorCode(second)).toBe("BOOKING_LIMIT");

		const poor = await member({
			credits: [{ amount: 30, creditType: "meeting_minutes" }],
		});
		const response = await bookRoom(poor, room, at(6, 15), at(6, 16));
		expect(response.status).toBe(409);
		expect(await errorCode(response)).toBe("INSUFFICIENT_CREDIT");
		const left = await db
			.select()
			.from(bookings)
			.where(eq(bookings.userId, poor.id));
		expect(left).toHaveLength(0);
	});
});

describe("cancellation and rescheduling", () => {
	it("restores credit once when cancelled in time; owners only", async () => {
		const room = await space(roomType);
		const booker = await member();
		const other = await member();
		const booking = await created<BookingBody>(
			await bookRoom(booker, room, at(7, 9), at(7, 10))
		);
		expect(
			(await call(`/bookings/${booking.id}/cancel`, other, "POST")).status
		).toBe(404);
		const results = await Promise.all(
			[1, 2, 3].map(() =>
				call(`/bookings/${booking.id}/cancel`, booker, "POST")
			)
		);
		expect(results.filter((r) => r.status === 200)).toHaveLength(1);
		expect(results.filter((r) => r.status === 409)).toHaveLength(2);
		expect(await minutesLeft(booker.subscriptionId)).toBe(300);
	});

	it("refuses late owner cancellations; staff follow the late policy", async () => {
		const strictType = await spaceType({
			bookingMode: "slot",
			cancellationDeadlineMinutes: 7 * 24 * 60,
			consumesCredit: "meeting_minutes",
			slotMinutes: 30,
		});
		const lenientType = await spaceType({
			bookingMode: "slot",
			cancellationDeadlineMinutes: 7 * 24 * 60,
			consumesCredit: "meeting_minutes",
			lateCancellationRestoresCredit: true,
			slotMinutes: 30,
		});
		const booker = await member();
		const strict = await created<BookingBody>(
			await bookRoom(booker, await space(strictType), at(1, 9), at(1, 10))
		);
		const lenient = await created<BookingBody>(
			await bookRoom(booker, await space(lenientType), at(1, 12), at(1, 13))
		);
		const late = await call(`/bookings/${strict.id}/cancel`, booker, "POST");
		expect(await errorCode(late)).toBe("CANCELLATION_DEADLINE");

		const staffStrict = (await (
			await call(
				`/reception/bookings/${strict.id}/cancel`,
				receptionist,
				"POST",
				{
					reason: "customer called",
				}
			)
		).json()) as BookingBody;
		expect(staffStrict.creditRestored).toBe(0);
		const staffLenient = (await (
			await call(
				`/reception/bookings/${lenient.id}/cancel`,
				receptionist,
				"POST"
			)
		).json()) as BookingBody;
		expect(staffLenient.creditRestored).toBe(60);
		expect(await minutesLeft(booker.subscriptionId)).toBe(240);
	});

	it("reschedules atomically and keeps the original when the new slot is full", async () => {
		const room = await space(roomType);
		const booker = await member();
		const rival = await member();
		const original = await created<BookingBody>(
			await bookRoom(booker, room, at(8, 9), at(8, 10))
		);
		await created(await bookRoom(rival, room, at(8, 14), at(8, 15)));
		const blocked = await call(
			`/bookings/${original.id}/reschedule`,
			booker,
			"POST",
			{
				endsAt: at(8, 15),
				startsAt: at(8, 14),
			}
		);
		expect(blocked.status).toBe(409);
		const [still] = await db
			.select({ status: bookings.status })
			.from(bookings)
			.where(eq(bookings.id, original.id));
		expect(still?.status).toBe("confirmed");

		const moved = await created<BookingBody>(
			await call(`/bookings/${original.id}/reschedule`, booker, "POST", {
				endsAt: at(8, 12),
				startsAt: at(8, 11),
			})
		);
		expect(moved.rescheduledFromId).toBe(original.id);
		expect(await minutesLeft(booker.subscriptionId)).toBe(240);
	});
});

describe("reception and walk-in guests", () => {
	it("registers guests without accounts and books a paid day pass", async () => {
		const desk = await space(deskType, 2);
		const guestResponse = await call(
			"/reception/guests",
			receptionist,
			"POST",
			{
				fullName: "Walk In",
				phone: "+218 91 555 0001",
			}
		);
		const guest = await created<{ id: string; phone: string }>(guestResponse);
		expect(guest.phone).toBe("+218915550001");
		expect(
			(
				await call("/reception/guests", receptionist, "POST", {
					fullName: "Same Phone",
					phone: "0915550001", // same number, local form
				})
			).status
		).toBe(409);
		const found = (await (
			await call("/reception/guests?q=walk", receptionist)
		).json()) as { items: { id: string }[] };
		expect(found.items.map((item) => item.id)).toContain(guest.id);

		const dayPass = {
			date: dayAhead(2),
			guestId: guest.id,
			payment: { amountDirham: 50_000, method: "cash" },
			spaceId: desk,
		};
		// No price is assumed: until the administrator sets one, guest bookings are refused.
		const unpriced = await call(
			"/reception/bookings",
			receptionist,
			"POST",
			dayPass
		);
		expect(unpriced.status).toBe(409);
		expect(
			(
				await call("/admin/guest-rates", admin, "POST", {
					kind: "day_pass",
					// Test value only; the real price is the administrator's decision.
					priceDirham: 50_000,
				})
			).status
		).toBe(201);
		expect(
			(await call("/reception/bookings", receptionist, "POST", dayPass)).status
		).toBe(403);
		await call(
			`/admin/staff/${receptionist.id}/permissions/payment.record`,
			admin,
			"PUT"
		);
		const booking = await created<BookingBody>(
			await call("/reception/bookings", receptionist, "POST", dayPass)
		);
		const [paid] = await db
			.select({ amount: payments.amountDirham, due: charges.amountDirham })
			.from(payments)
			.innerJoin(charges, eq(charges.id, payments.chargeId))
			.where(eq(charges.bookingId, booking.id));
		expect(paid).toEqual({ amount: 50_000, due: 50_000 });
		const again = await call("/reception/bookings", receptionist, "POST", {
			...dayPass,
			payment: undefined,
		});
		expect(await errorCode(again)).toBe("BOOKING_OVERLAP");
	});

	it("books for members at the desk and keeps lists scoped", async () => {
		const room = await space(roomType);
		const booker = await member();
		const subscriber = await account();
		await created(
			await call("/reception/bookings", receptionist, "POST", {
				endsAt: at(9, 10),
				spaceId: room,
				startsAt: at(9, 9),
				userId: booker.id,
			})
		);
		const memberPayment = await call(
			"/reception/bookings",
			receptionist,
			"POST",
			{
				endsAt: at(9, 12),
				payment: { amountDirham: 1, method: "cash" },
				spaceId: room,
				startsAt: at(9, 11),
				userId: booker.id,
			}
		);
		expect(memberPayment.status).toBe(400);
		expect(
			(
				await call("/reception/bookings", subscriber, "POST", {
					date: dayAhead(9),
					spaceId: room,
					userId: booker.id,
				})
			).status
		).toBe(403);

		const range = `from=${encodeURIComponent(at(9, 0))}&to=${encodeURIComponent(at(10, 0))}`;
		const own = (await (await call(`/bookings?${range}`, booker)).json()) as {
			items: { userId: string }[];
		};
		expect(own.items.every((item) => item.userId === booker.id)).toBe(true);
		const other = (await (
			await call(`/bookings?${range}`, subscriber)
		).json()) as {
			items: unknown[];
		};
		expect(other.items).toHaveLength(0);
		expect(
			(await call(`/reception/bookings?${range}`, subscriber)).status
		).toBe(403);
		const desk = await db
			.select()
			.from(bookings)
			.where(
				and(eq(bookings.userId, booker.id), eq(bookings.source, "reception"))
			);
		expect(desk).toHaveLength(1);
	});
});
