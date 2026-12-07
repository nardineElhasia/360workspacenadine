import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { ZodError } from "zod";

export type ErrorCode =
	| "ACCOUNT_NOT_APPROVED"
	| "BAD_REQUEST"
	| "BOOKING_CAPACITY"
	| "BOOKING_LIMIT"
	| "DISCOUNT_LIMIT"
	| "UNPAID_CHARGES"
	| "BOOKING_OVERLAP"
	| "BOOKING_RULE"
	| "CANCELLATION_DEADLINE"
	| "CONFLICT"
	| "FORBIDDEN"
	| "INSUFFICIENT_CREDIT"
	| "INTERNAL"
	| "NO_ACTIVE_SUBSCRIPTION"
	| "NOT_FOUND"
	| "RATE_LIMITED"
	| "SERVICE_UNAVAILABLE"
	| "SUBSCRIPTION_OVERLAP"
	| "UNAUTHENTICATED"
	| "VALIDATION";

/** Domain error that maps to an HTTP response; message is safe to show to users. */
export class AppError extends Error {
	readonly code: ErrorCode;
	readonly status: ContentfulStatusCode;
	readonly details?: unknown;

	constructor(
		status: ContentfulStatusCode,
		code: ErrorCode,
		message: string,
		details?: unknown,
		options?: { cause?: unknown }
	) {
		super(message, options);
		this.code = code;
		this.status = status;
		this.details = details;
	}
}

export const notFound = (what: string) =>
	new AppError(404, "NOT_FOUND", `${what} not found`);

interface PgLikeError {
	code?: string;
	constraint?: string;
}

const PG_CONSTRAINT_ERRORS: Record<string, [ErrorCode, string]> = {
	attendance_correction_required: [
		"CONFLICT",
		"Presence times change only through an attendance correction",
	],
	attendance_times_order: ["CONFLICT", "Check-out cannot be before check-in"],
	bookings_capacity: [
		"BOOKING_CAPACITY",
		"This space is full for the requested time",
	],
	bookings_immutable_owner: [
		"CONFLICT",
		"Owner, payer and overtime terms of a booking cannot change",
	],
	bookings_no_guest_overlap: [
		"BOOKING_OVERLAP",
		"This guest already has a booking at that time",
	],
	bookings_no_user_overlap: [
		"BOOKING_OVERLAP",
		"You already have a booking at that time",
	],
	bookings_space_active: ["CONFLICT", "This space is not bookable"],
	bookings_status_transition: [
		"CONFLICT",
		"This booking change is not allowed",
	],
	charge_adjustments_bound: [
		"CONFLICT",
		"The adjustment would leave less due than already paid; refund first",
	],
	charge_adjustments_idempotency_key_key: [
		"CONFLICT",
		"This adjustment was already recorded",
	],
	charges_immutable: [
		"CONFLICT",
		"Charges cannot change; record an adjustment instead",
	],
	credit_ledger_balance: ["INSUFFICIENT_CREDIT", "Not enough credit left"],
	guests_phone_live_idx: ["CONFLICT", "A guest with this phone already exists"],
	offline_operations_immutable: [
		"CONFLICT",
		"This offline operation was already resolved",
	],
	overtime_sessions_immutable: [
		"CONFLICT",
		"A finished overtime session changes only through a correction",
	],
	payments_charge_bound: [
		"CONFLICT",
		"The amount is outside the balance of the charge",
	],
	payments_charge_review: [
		"CONFLICT",
		"This charge awaits review before it can be paid",
	],
	plans_code_key: ["CONFLICT", "A plan with this code already exists"],
	spaces_capacity_below_bookings: [
		"CONFLICT",
		"Future bookings need more places than this capacity",
	],
	spaces_has_active_bookings: [
		"CONFLICT",
		"This space has future bookings; cancel or move them first",
	],
	staff_permissions_grantee: [
		"CONFLICT",
		"Financial permissions apply to receptionists only",
	],
	staff_permissions_grantor: ["FORBIDDEN", "Permission denied"],
	subscriptions_no_overlap: [
		"SUBSCRIPTION_OVERLAP",
		"This person already has a subscription for that period",
	],
	subscriptions_renewed_from_id_key: [
		"CONFLICT",
		"This subscription has already been renewed",
	],
	subscriptions_status_transition: [
		"CONFLICT",
		"This status change is not allowed",
	],
	visits_immutable: [
		"CONFLICT",
		"Visit history changes only through an attendance correction",
	],
};

const PG_CONNECTION_CODES = new Set([
	"ECONNREFUSED",
	"57P01",
	"57P03",
	"08006",
]);

/** Translates Postgres errors (possibly wrapped by Drizzle) into AppErrors. */
export function fromDatabaseError(error: unknown): AppError | null {
	if (typeof error !== "object" || error === null) {
		return null;
	}
	const wrapped = error as { cause?: PgLikeError };
	const cause: PgLikeError = wrapped.cause ?? (error as PgLikeError);
	if (!cause.code) {
		return null;
	}
	const known = cause.constraint && PG_CONSTRAINT_ERRORS[cause.constraint];
	if (known) {
		return new AppError(409, known[0], known[1]);
	}
	if (
		cause.code === "23503" ||
		cause.code === "23505" ||
		cause.code === "23514" ||
		cause.code === "23P01"
	) {
		return new AppError(409, "CONFLICT", "This conflicts with existing data");
	}
	if (PG_CONNECTION_CODES.has(cause.code)) {
		return new AppError(
			503,
			"SERVICE_UNAVAILABLE",
			"Service temporarily unavailable"
		);
	}
	return null;
}

export const errorBody = (
	code: ErrorCode,
	message: string,
	details?: unknown
) => ({ error: { code, details, message } }) as const;

/** Hono onError handler: never leaks internals. */
export function handleError(error: Error, c: Context) {
	if (error instanceof ZodError) {
		return c.json(
			errorBody("VALIDATION", "Invalid request", error.issues),
			400
		);
	}
	const appError = error instanceof AppError ? error : fromDatabaseError(error);
	if (appError) {
		return c.json(
			errorBody(appError.code, appError.message, appError.details),
			appError.status
		);
	}
	console.error(error);
	return c.json(errorBody("INTERNAL", "Unexpected server error"), 500);
}
