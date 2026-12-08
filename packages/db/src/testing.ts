import "varlock/auto-load";

import { randomInt, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";

import { createDb, type Database } from "./index";
import { subscriberDevices } from "./schema/access";
import { user } from "./schema/auth";
import { spaces, spaceTypes } from "./schema/catalog";
import { guests } from "./schema/guests";

const TEST_DB_SUFFIX = "_test";
const DEV_DB_SUFFIX_PATTERN = /_(dev|test)$/;

/** Uses TEST_DATABASE_URL, or DATABASE_URL with the database renamed to <name>_test. */
export function testDatabaseUrl(databaseName?: string): string {
	const explicit = process.env.TEST_DATABASE_URL;
	const base = process.env.DATABASE_URL;
	if (!(explicit || base)) {
		throw new Error("DATABASE_URL or TEST_DATABASE_URL must be set");
	}
	const url = new URL(explicit ?? (base as string));
	if (databaseName) {
		url.pathname = `/${databaseName}`;
	} else if (!explicit) {
		url.pathname = `${url.pathname.replace(DEV_DB_SUFFIX_PATTERN, "")}${TEST_DB_SUFFIX}`;
	}
	if (!url.pathname.endsWith(TEST_DB_SUFFIX)) {
		throw new Error("Refusing to run tests against a non-test database");
	}
	return url.toString();
}

const migrationsFolder = fileURLToPath(
	new URL("./migrations", import.meta.url)
);

/** Recreates the public schema of the *_test database and applies all migrations. */
export async function resetTestDatabase(
	databaseName?: string
): Promise<Database> {
	const db = createDb({ DATABASE_URL: testDatabaseUrl(databaseName) });
	await db.execute(sql`drop schema if exists public cascade`);
	await db.execute(sql`drop schema if exists drizzle cascade`);
	await db.execute(sql`create schema public`);
	await migrate(db, { migrationsFolder });
	return db;
}

const PHONE_SUBSCRIBERS = 10_000_000;
const MOBILE_PREFIXES = ["91", "92", "93", "94", "95"] as const;

/** A random valid Libyan mobile number (+2189[1-5]XXXXXXX). */
export function testPhone(): string {
	const prefix = MOBILE_PREFIXES[randomInt(MOBILE_PREFIXES.length)];
	const subscriber = String(randomInt(PHONE_SUBSCRIBERS)).padStart(7, "0");
	return `+218${prefix}${subscriber}`;
}

const NAME_LETTERS = "abcdefghij";

/** A unique person name with no digits (names are letters only): testName("Person", 12) → "Person Bc". */
export function testName(prefix: string, counter: number): string {
	const suffix = [...String(counter)]
		.map((digit) => NAME_LETTERS[Number(digit)])
		.join("");
	return `${prefix} ${suffix.charAt(0).toUpperCase()}${suffix.slice(1)}`;
}

export async function createUser(
	db: Database,
	role: "admin" | "receptionist" | "subscriber" = "subscriber"
): Promise<string> {
	const id = randomUUID();
	await db.insert(user).values({
		email: `${id}@example.test`,
		id,
		name: `Test ${role}`,
		phone: testPhone(),
		role,
	});
	return id;
}

export async function createSpaceType(db: Database): Promise<string> {
	const [type] = await db
		.insert(spaceTypes)
		.values({
			bookingMode: "slot",
			code: `type-${randomUUID()}`,
			nameAr: "نوع",
			nameEn: "Type",
			slotMinutes: 30,
		})
		.returning({ id: spaceTypes.id });
	return (type as { id: string }).id;
}

/** Creates a space; with no type given, each space gets its own new type. */
export async function createSpace(
	db: Database,
	capacity: number,
	isActive = true,
	spaceTypeId?: string
): Promise<string> {
	const typeId = spaceTypeId ?? (await createSpaceType(db));
	const [space] = await db
		.insert(spaces)
		.values({
			capacity,
			code: `space-${randomUUID()}`,
			isActive,
			nameAr: "مساحة",
			nameEn: "Space",
			spaceTypeId: typeId,
		})
		.returning({ id: spaces.id });
	return (space as { id: string }).id;
}

/** Enrolls a subscriber device (a fake public key; tests never verify signatures). */
export async function createSubscriberDevice(
	db: Database,
	userId: string,
	status: "pending" | "active" = "active"
): Promise<string> {
	const thumbprint = randomUUID();
	const [device] = await db
		.insert(subscriberDevices)
		.values({
			approvedAt: status === "active" ? new Date() : null,
			keyThumbprint: thumbprint,
			label: "Test phone",
			publicKeyJwk: { crv: "P-256", kty: "EC", x: thumbprint, y: thumbprint },
			status,
			userId,
		})
		.returning({ id: subscriberDevices.id });
	return (device as { id: string }).id;
}

export async function createGuest(
	db: Database,
	phone?: string
): Promise<string> {
	const [guest] = await db
		.insert(guests)
		.values({ fullName: "Walk-in Guest", phone })
		.returning({ id: guests.id });
	return (guest as { id: string }).id;
}

interface PgError {
	code?: string;
	constraint?: string;
}

/** Resolves to the Postgres error (code + constraint) a query raised, or null if it succeeded. */
export async function pgError(
	query: Promise<unknown>
): Promise<PgError | null> {
	try {
		await query;
		return null;
	} catch (error) {
		const cause = (error as { cause?: PgError }).cause ?? (error as PgError);
		return { code: cause.code, constraint: cause.constraint };
	}
}
