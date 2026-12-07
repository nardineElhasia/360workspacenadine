import "varlock/auto-load";

import { and, eq, inArray, isNull } from "drizzle-orm";

import { createDb } from "./index";
import { planCredits, plans, spaces, spaceTypes } from "./schema/catalog";
import { accessPoints, locations } from "./schema/locations";
import { systemSettings } from "./schema/system";

const LYD = 1000;

/**
 * Initial reference data from the 360 Space proposal. Idempotent: existing rows
 * (matched by code/key) are never overwritten, so admin edits are preserved.
 */
const planSeed = [
	{
		billingUnit: "month" as const,
		code: "pro",
		credits: [{ amount: 15, creditType: "printing_pages" as const }],
		durationDays: 30,
		internetMbps: 8,
		nameAr: "برو",
		nameEn: "Pro",
		priceDirham: 500 * LYD,
		sortOrder: 1,
	},
	{
		billingUnit: "month" as const,
		code: "advanced",
		credits: [
			{ amount: 5 * 60, creditType: "meeting_minutes" as const },
			{ amount: 45, creditType: "printing_pages" as const },
		],
		durationDays: 30,
		internetMbps: 16,
		nameAr: "متقدم",
		nameEn: "Advanced",
		priceDirham: 750 * LYD,
		sortOrder: 2,
	},
	{
		billingUnit: "month" as const,
		code: "ultimate",
		credits: [
			{ amount: 20 * 60, creditType: "meeting_minutes" as const },
			{ amount: 60, creditType: "printing_pages" as const },
		],
		durationDays: 30,
		internetMbps: 24,
		nameAr: "ألتيميت",
		nameEn: "Ultimate",
		priceDirham: 900 * LYD,
		sortOrder: 3,
	},
	{
		billingUnit: "day" as const,
		code: "daily",
		credits: [],
		durationDays: 1,
		internetMbps: 12,
		nameAr: "يومي",
		nameEn: "Daily",
		priceDirham: 50 * LYD,
		sortOrder: 4,
	},
];

const spaceTypeSeed = [
	{
		bookingMode: "daily" as const,
		code: "shared_seat",
		nameAr: "مقعد مشترك",
		nameEn: "Shared seat",
		sortOrder: 1,
	},
	{
		bookingMode: "daily" as const,
		code: "dedicated_desk",
		nameAr: "مكتب مخصص",
		nameEn: "Dedicated desk",
		sortOrder: 2,
	},
	{
		bookingMode: "slot" as const,
		cancellationDeadlineMinutes: 120,
		code: "meeting_room",
		consumesCredit: "meeting_minutes" as const,
		maxAdvanceDays: 30,
		maxMinutes: 240,
		minMinutes: 30,
		nameAr: "غرفة اجتماعات",
		nameEn: "Meeting room",
		slotMinutes: 30,
		sortOrder: 3,
	},
];

const DESK_COUNT = 10;

const spaceSeed = [
	{
		capacity: 30,
		code: "OPEN-1",
		nameAr: "المساحة المفتوحة",
		nameEn: "Open area",
		type: "shared_seat",
	},
	...Array.from({ length: DESK_COUNT }, (_, index) => {
		const number = String(index + 1).padStart(2, "0");
		return {
			capacity: 1,
			code: `DESK-${number}`,
			nameAr: `مكتب ${number}`,
			nameEn: `Desk ${number}`,
			type: "dedicated_desk",
		};
	}),
	{
		capacity: 1,
		code: "ROOM-A",
		nameAr: "غرفة الاجتماعات أ",
		nameEn: "Meeting room A",
		type: "meeting_room",
	},
	{
		capacity: 1,
		code: "ROOM-B",
		nameAr: "غرفة الاجتماعات ب",
		nameEn: "Meeting room B",
		type: "meeting_room",
	},
];

const settingsSeed: { key: string; value: unknown }[] = [
	{ key: "timezone", value: "Africa/Tripoli" },
	{ key: "currency", value: { code: "LYD", minorUnits: LYD } },
	{ key: "qr.ttlSeconds", value: 30 },
	{ key: "booking.expiryAlertMinutes", value: 15 },
	{ key: "openingHours", value: { end: "22:00", start: "08:00" } },
	{ key: "walkIn.enabled", value: true },
	// Policy defaults (all editable by the administrator).
	{ key: "access.maxSubscriberDevices", value: 1 },
	{ key: "booking.noShowGraceMinutes", value: 15 },
	{ key: "subscription.renewalReminderDays", value: 3 },
	{ key: "retention.qrTokenDays", value: 7 },
	{ key: "retention.notificationDays", value: 180 },
	{ key: "retention.guestInactiveMonths", value: 24 },
	{ key: "jobs.pollSeconds", value: 30 },
	{ key: "subscription.creditCycleDays", value: 30 },
	{ key: "booking.checkInEarlyMinutes", value: 15 },
	{ key: "overtime.enabled", value: true },
	// Guest prices are tariffs in guest_rates, set by the administrator (none seeded).
	{
		key: "guests.policy",
		value: { allowedSpaceTypeIds: null, allowReentry: true },
	},
	// Unpaid charges: warn only until the administrator chooses a stricter policy.
	{
		key: "charges.unpaidPolicy",
		value: { graceDays: 7, mode: "warn", thresholdDirham: 0 },
	},
	{ key: "closedDates", value: [] },
	{ key: "retention.guestAnonymization", value: "dry_run" },
	{ key: "offline.maxClockSkewMinutes", value: 5 },
	{ key: "offline.maxAgeHours", value: 48 },
];

async function seed() {
	const url = process.env.DATABASE_URL;
	if (!url) {
		throw new Error("DATABASE_URL is not set");
	}
	const db = createDb({ DATABASE_URL: url });

	await db.transaction(async (tx) => {
		await tx
			.insert(plans)
			.values(planSeed.map(({ credits: _credits, ...plan }) => plan))
			.onConflictDoNothing({ target: plans.code });
		const planRows = await tx
			.select({ code: plans.code, id: plans.id })
			.from(plans)
			.where(
				inArray(
					plans.code,
					planSeed.map((plan) => plan.code)
				)
			);
		const planId = new Map(planRows.map((plan) => [plan.code, plan.id]));
		const creditRows = planSeed.flatMap((plan) => {
			const id = planId.get(plan.code);
			return id
				? plan.credits.map((credit) => ({ ...credit, planId: id }))
				: [];
		});
		if (creditRows.length > 0) {
			await tx.insert(planCredits).values(creditRows).onConflictDoNothing();
		}

		await tx
			.insert(spaceTypes)
			.values(spaceTypeSeed)
			.onConflictDoNothing({ target: spaceTypes.code });
		const types = await tx
			.select({ code: spaceTypes.code, id: spaceTypes.id })
			.from(spaceTypes);
		const typeId = new Map(types.map((type) => [type.code, type.id]));

		await tx
			.insert(spaces)
			.values(
				spaceSeed.map(({ type, ...space }) => {
					const spaceTypeId = typeId.get(type);
					if (!spaceTypeId) {
						throw new Error(`Unknown space type ${type}`);
					}
					return { ...space, spaceTypeId };
				})
			)
			.onConflictDoNothing({ target: spaces.code });

		// One site with one zone. Floors and more zones are added by the admin as data;
		// none are assumed here because the real floor plan is not specified.
		await tx
			.insert(locations)
			.values({
				code: "SITE",
				kind: "site",
				nameAr: "مساحة 360",
				nameEn: "360 Space",
			})
			.onConflictDoNothing({ target: locations.code });
		const [site] = await tx
			.select({ id: locations.id })
			.from(locations)
			.where(eq(locations.code, "SITE"));
		if (!site) {
			throw new Error("Site location missing");
		}
		await tx
			.insert(locations)
			.values({
				code: "MAIN",
				kind: "zone",
				nameAr: "المنطقة الرئيسية",
				nameEn: "Main zone",
				parentId: site.id,
			})
			.onConflictDoNothing({ target: locations.code });
		const [zone] = await tx
			.select({ id: locations.id })
			.from(locations)
			.where(eq(locations.code, "MAIN"));
		if (!zone) {
			throw new Error("Main zone missing");
		}
		await tx
			.update(spaces)
			.set({ locationId: zone.id })
			.where(
				and(
					isNull(spaces.locationId),
					inArray(
						spaces.code,
						spaceSeed.map((space) => space.code)
					)
				)
			);
		await tx
			.insert(accessPoints)
			.values([
				{
					code: "RECEPTION",
					kind: "reception_scanner",
					locationId: zone.id,
					mode: "bidirectional",
					nameAr: "مكتب الاستقبال",
					nameEn: "Reception desk",
				},
				{
					code: "SIM-ENTRY",
					kind: "simulator",
					locationId: zone.id,
					mode: "entry",
					nameAr: "بوابة دخول (محاكاة)",
					nameEn: "Entry gate (simulator)",
				},
				{
					code: "SIM-EXIT",
					kind: "simulator",
					locationId: zone.id,
					mode: "exit",
					nameAr: "بوابة خروج (محاكاة)",
					nameEn: "Exit gate (simulator)",
				},
			])
			.onConflictDoNothing({ target: accessPoints.code });

		await tx
			.insert(systemSettings)
			.values(settingsSeed)
			.onConflictDoNothing({ target: systemSettings.key });
	});

	await db.$client.end();
}

await seed();
