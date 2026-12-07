import { pgEnum, timestamp } from "drizzle-orm/pg-core";

export const billingUnit = pgEnum("billing_unit", ["day", "month"]);

export const creditType = pgEnum("credit_type", [
	"meeting_minutes",
	"printing_pages",
]);

export const creditRenewal = pgEnum("credit_renewal", ["once", "monthly"]);

export const subscriptionStatus = pgEnum("subscription_status", [
	"pending_payment",
	"active",
	"suspended",
	"expired",
	"cancelled",
]);

export const paymentKind = pgEnum("payment_kind", ["payment", "refund"]);

export const paymentMethod = pgEnum("payment_method", [
	"cash",
	"bank_transfer",
	"card_terminal",
]);

export const ledgerReason = pgEnum("ledger_reason", [
	"grant",
	"renewal",
	"usage",
	"adjustment",
	"reversal",
	"expiration",
	"rollover",
]);

/** What happens to unused credits when a subscription is renewed. */
export const creditRollover = pgEnum("credit_rollover", [
	"none",
	"limited",
	"full",
]);

export const bookingMode = pgEnum("booking_mode", ["daily", "slot"]);

export const bookingStatus = pgEnum("booking_status", [
	"confirmed",
	"checked_in",
	"completed",
	"cancelled",
	"expired",
	"no_show",
]);

export const bookingSource = pgEnum("booking_source", ["self", "reception"]);

export const deviceKind = pgEnum("device_kind", [
	"reception_scanner",
	"door",
	"turnstile",
	"simulator",
]);

export const accessMethod = pgEnum("access_method", ["qr", "manual", "system"]);

export const accessDirection = pgEnum("access_direction", ["entry", "exit"]);

export const accessPointMode = pgEnum("access_point_mode", [
	"entry",
	"exit",
	"bidirectional",
]);

export const accessResult = pgEnum("access_result", ["granted", "denied"]);

export const locationKind = pgEnum("location_kind", ["site", "floor", "zone"]);

export const subscriberDeviceStatus = pgEnum("subscriber_device_status", [
	"pending",
	"active",
	"revoked",
]);

export const jobStatus = pgEnum("job_status", [
	"queued",
	"running",
	"succeeded",
	"dead",
]);

export const notificationType = pgEnum("notification_type", [
	"account_approved",
	"account_rejected",
	"booking_confirmed",
	"booking_cancelled",
	"booking_expiring",
	"booking_expired",
	"subscription_expiring",
	"subscription_expired",
	"credits_low",
	"reception_alert",
	"device_approved",
	"device_revoked",
]);

/** Financial capabilities an admin grants to individual receptionists (admins hold all). */
export const financialPermission = pgEnum("financial_permission", [
	"payment.read",
	"payment.record",
	"payment.installment",
	"payment.refund",
	"report.finance",
]);

/** Shared audit timestamps (timezone-aware). */
export const timestamps = {
	createdAt: timestamp("created_at", { withTimezone: true })
		.defaultNow()
		.notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true })
		.defaultNow()
		.$onUpdate(() => new Date())
		.notNull(),
};
