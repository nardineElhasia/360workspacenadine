CREATE TYPE "access_method" AS ENUM('qr', 'manual');--> statement-breakpoint
CREATE TYPE "billing_unit" AS ENUM('day', 'month');--> statement-breakpoint
CREATE TYPE "booking_mode" AS ENUM('daily', 'slot');--> statement-breakpoint
CREATE TYPE "booking_source" AS ENUM('self', 'reception');--> statement-breakpoint
CREATE TYPE "booking_status" AS ENUM('confirmed', 'checked_in', 'completed', 'cancelled', 'expired', 'no_show');--> statement-breakpoint
CREATE TYPE "credit_renewal" AS ENUM('once', 'monthly');--> statement-breakpoint
CREATE TYPE "credit_type" AS ENUM('meeting_minutes', 'printing_pages');--> statement-breakpoint
CREATE TYPE "device_kind" AS ENUM('reception_scanner', 'door', 'turnstile', 'simulator');--> statement-breakpoint
CREATE TYPE "ledger_reason" AS ENUM('grant', 'renewal', 'usage', 'adjustment', 'reversal');--> statement-breakpoint
CREATE TYPE "notification_type" AS ENUM('account_approved', 'account_rejected', 'booking_confirmed', 'booking_cancelled', 'booking_expiring', 'booking_expired', 'subscription_expiring', 'subscription_expired', 'credits_low', 'reception_alert');--> statement-breakpoint
CREATE TYPE "payment_kind" AS ENUM('payment', 'refund');--> statement-breakpoint
CREATE TYPE "payment_method" AS ENUM('cash', 'bank_transfer', 'card_terminal');--> statement-breakpoint
CREATE TYPE "subscription_status" AS ENUM('pending_payment', 'active', 'suspended', 'expired', 'cancelled');--> statement-breakpoint
CREATE TABLE "devices" (
	"api_key_hash" text NOT NULL UNIQUE,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"is_active" boolean DEFAULT true NOT NULL,
	"kind" "device_kind" NOT NULL,
	"last_seen_at" timestamp with time zone,
	"name" text NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "devices_revoked_check" CHECK ("revoked_at" is null or "is_active" = false)
);
--> statement-breakpoint
CREATE TABLE "qr_tokens" (
	"expires_at" timestamp with time zone NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"issued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"redeemed_at" timestamp with time zone,
	"redeemed_device_id" uuid,
	"token_hash" text NOT NULL UNIQUE,
	"user_id" text NOT NULL,
	CONSTRAINT "qr_tokens_expiry_check" CHECK ("expires_at" > "issued_at")
);
--> statement-breakpoint
CREATE TABLE "visits" (
	"booking_id" uuid,
	"checked_in_at" timestamp with time zone DEFAULT now() NOT NULL,
	"checked_in_by" text,
	"checked_out_at" timestamp with time zone,
	"checked_out_by" text,
	"check_in_device_id" uuid,
	"check_in_method" "access_method" NOT NULL,
	"check_out_method" "access_method",
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"user_id" text NOT NULL,
	CONSTRAINT "visits_checkout_check" CHECK ("checked_out_at" is null or "checked_out_at" >= "checked_in_at"),
	CONSTRAINT "visits_checkout_method_check" CHECK (("checked_out_at" is null) = ("check_out_method" is null))
);
--> statement-breakpoint
CREATE TABLE "account" (
	"access_token" text,
	"access_token_expires_at" timestamp with time zone,
	"account_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"id" text PRIMARY KEY,
	"id_token" text,
	"password" text,
	"provider_id" text NOT NULL,
	"refresh_token" text,
	"refresh_token_expires_at" timestamp with time zone,
	"scope" text,
	"updated_at" timestamp with time zone NOT NULL,
	"user_id" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "session" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"id" text PRIMARY KEY,
	"impersonated_by" text,
	"ip_address" text,
	"token" text NOT NULL UNIQUE,
	"updated_at" timestamp with time zone NOT NULL,
	"user_agent" text,
	"user_id" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user" (
	"approval_status" text DEFAULT 'pending' NOT NULL,
	"ban_expires" timestamp with time zone,
	"banned" boolean DEFAULT false NOT NULL,
	"ban_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"email" text NOT NULL UNIQUE,
	"email_verified" boolean DEFAULT false NOT NULL,
	"id" text PRIMARY KEY,
	"image" text,
	"locale" text DEFAULT 'ar' NOT NULL,
	"name" text NOT NULL,
	"phone" text NOT NULL UNIQUE,
	"role" text DEFAULT 'subscriber' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_approval_status_check" CHECK ("approval_status" in ('pending', 'approved', 'rejected')),
	CONSTRAINT "user_locale_check" CHECK ("locale" in ('ar', 'en')),
	CONSTRAINT "user_role_check" CHECK ("role" in ('admin', 'receptionist', 'subscriber'))
);
--> statement-breakpoint
CREATE TABLE "verification" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"id" text PRIMARY KEY,
	"identifier" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"value" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "credit_ledger" (
	"actor_id" text,
	"booking_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"credit_type" "credit_type" NOT NULL,
	"delta" integer NOT NULL,
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "credit_ledger_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"note" text,
	"reason" "ledger_reason" NOT NULL,
	"subscription_id" uuid NOT NULL,
	CONSTRAINT "credit_ledger_delta_check" CHECK ("delta" <> 0)
);
--> statement-breakpoint
CREATE TABLE "payments" (
	"amount_dirham" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"kind" "payment_kind" DEFAULT 'payment'::"payment_kind" NOT NULL,
	"method" "payment_method" NOT NULL,
	"note" text,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"received_by" text NOT NULL,
	"reference" text,
	"subscription_id" uuid NOT NULL,
	CONSTRAINT "payments_amount_check" CHECK ("amount_dirham" > 0)
);
--> statement-breakpoint
CREATE TABLE "subscriptions" (
	"auto_renew" boolean DEFAULT false NOT NULL,
	"cancelled_at" timestamp with time zone,
	"created_by" text,
	"ends_at" timestamp with time zone NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"plan_id" uuid NOT NULL,
	"plan_snapshot" jsonb NOT NULL,
	"price_dirham" integer NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"status" "subscription_status" DEFAULT 'pending_payment'::"subscription_status" NOT NULL,
	"suspended_at" timestamp with time zone,
	"user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "subscriptions_period_check" CHECK ("ends_at" > "starts_at"),
	CONSTRAINT "subscriptions_price_check" CHECK ("price_dirham" >= 0)
);
--> statement-breakpoint
CREATE TABLE "bookings" (
	"cancelled_at" timestamp with time zone,
	"cancelled_by" text,
	"cancel_reason" text,
	"created_by" text,
	"ends_at" timestamp with time zone NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"source" "booking_source" DEFAULT 'self'::"booking_source" NOT NULL,
	"space_id" uuid NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"status" "booking_status" DEFAULT 'confirmed'::"booking_status" NOT NULL,
	"subscription_id" uuid,
	"user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bookings_period_check" CHECK ("ends_at" > "starts_at"),
	CONSTRAINT "bookings_cancel_check" CHECK (("status" = 'cancelled') = ("cancelled_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "plan_credits" (
	"amount" integer NOT NULL,
	"credit_type" "credit_type",
	"plan_id" uuid,
	"renewal" "credit_renewal" DEFAULT 'monthly'::"credit_renewal" NOT NULL,
	CONSTRAINT "plan_credits_pkey" PRIMARY KEY("plan_id","credit_type"),
	CONSTRAINT "plan_credits_amount_check" CHECK ("amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "plans" (
	"billing_unit" "billing_unit" NOT NULL,
	"code" text NOT NULL UNIQUE,
	"description_ar" text,
	"description_en" text,
	"duration_days" integer NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"internet_mbps" integer,
	"is_active" boolean DEFAULT true NOT NULL,
	"max_active_bookings" integer,
	"max_advance_days" integer,
	"name_ar" text NOT NULL,
	"name_en" text NOT NULL,
	"price_dirham" integer NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plans_price_check" CHECK ("price_dirham" >= 0),
	CONSTRAINT "plans_duration_check" CHECK ("duration_days" > 0),
	CONSTRAINT "plans_internet_check" CHECK ("internet_mbps" is null or "internet_mbps" >= 0),
	CONSTRAINT "plans_max_active_bookings_check" CHECK ("max_active_bookings" is null or "max_active_bookings" > 0),
	CONSTRAINT "plans_max_advance_days_check" CHECK ("max_advance_days" is null or "max_advance_days" >= 0)
);
--> statement-breakpoint
CREATE TABLE "space_types" (
	"booking_mode" "booking_mode" NOT NULL,
	"cancellation_deadline_minutes" integer DEFAULT 60 NOT NULL,
	"code" text NOT NULL UNIQUE,
	"consumes_credit" "credit_type",
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"is_active" boolean DEFAULT true NOT NULL,
	"max_advance_days" integer DEFAULT 14 NOT NULL,
	"max_minutes" integer,
	"min_minutes" integer,
	"name_ar" text NOT NULL,
	"name_en" text NOT NULL,
	"slot_minutes" integer,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "space_types_slot_check" CHECK ("booking_mode" = 'daily' or ("slot_minutes" is not null and "slot_minutes" > 0)),
	CONSTRAINT "space_types_cancellation_check" CHECK ("cancellation_deadline_minutes" >= 0),
	CONSTRAINT "space_types_advance_check" CHECK ("max_advance_days" >= 0),
	CONSTRAINT "space_types_minutes_check" CHECK ("min_minutes" is null or "max_minutes" is null or "min_minutes" <= "max_minutes")
);
--> statement-breakpoint
CREATE TABLE "spaces" (
	"capacity" integer NOT NULL,
	"code" text NOT NULL UNIQUE,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"is_active" boolean DEFAULT true NOT NULL,
	"name_ar" text NOT NULL,
	"name_en" text NOT NULL,
	"notes" text,
	"space_type_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "spaces_capacity_check" CHECK ("capacity" > 0)
);
--> statement-breakpoint
CREATE TABLE "audit_logs" (
	"action" text NOT NULL,
	"actor_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"data" jsonb,
	"entity_id" text,
	"entity_type" text NOT NULL,
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "audit_logs_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"ip_address" text,
	"request_id" uuid
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"data" jsonb DEFAULT '{}' NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"read_at" timestamp with time zone,
	"type" "notification_type" NOT NULL,
	"user_id" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "system_settings" (
	"key" text PRIMARY KEY,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" text,
	"value" jsonb NOT NULL
);
--> statement-breakpoint
CREATE INDEX "qr_tokens_user_idx" ON "qr_tokens" ("user_id");--> statement-breakpoint
CREATE INDEX "qr_tokens_expires_idx" ON "qr_tokens" ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "visits_one_open_per_user_idx" ON "visits" ("user_id") WHERE "checked_out_at" is null;--> statement-breakpoint
CREATE INDEX "visits_checked_in_at_idx" ON "visits" ("checked_in_at");--> statement-breakpoint
CREATE INDEX "visits_booking_idx" ON "visits" ("booking_id");--> statement-breakpoint
CREATE INDEX "account_userId_idx" ON "account" ("user_id");--> statement-breakpoint
CREATE INDEX "session_userId_idx" ON "session" ("user_id");--> statement-breakpoint
CREATE INDEX "user_approval_status_idx" ON "user" ("approval_status");--> statement-breakpoint
CREATE INDEX "verification_identifier_idx" ON "verification" ("identifier");--> statement-breakpoint
CREATE INDEX "credit_ledger_subscription_type_idx" ON "credit_ledger" ("subscription_id","credit_type");--> statement-breakpoint
CREATE INDEX "credit_ledger_booking_idx" ON "credit_ledger" ("booking_id");--> statement-breakpoint
CREATE INDEX "payments_subscription_idx" ON "payments" ("subscription_id");--> statement-breakpoint
CREATE INDEX "payments_received_at_idx" ON "payments" ("received_at");--> statement-breakpoint
CREATE UNIQUE INDEX "subscriptions_one_active_per_user_idx" ON "subscriptions" ("user_id") WHERE "status" = 'active';--> statement-breakpoint
CREATE INDEX "subscriptions_user_idx" ON "subscriptions" ("user_id");--> statement-breakpoint
CREATE INDEX "subscriptions_status_ends_idx" ON "subscriptions" ("status","ends_at");--> statement-breakpoint
CREATE INDEX "bookings_space_starts_idx" ON "bookings" ("space_id","starts_at");--> statement-breakpoint
CREATE INDEX "bookings_user_starts_idx" ON "bookings" ("user_id","starts_at");--> statement-breakpoint
CREATE INDEX "bookings_status_ends_idx" ON "bookings" ("status","ends_at");--> statement-breakpoint
CREATE INDEX "spaces_space_type_idx" ON "spaces" ("space_type_id");--> statement-breakpoint
CREATE INDEX "audit_logs_entity_idx" ON "audit_logs" ("entity_type","entity_id");--> statement-breakpoint
CREATE INDEX "audit_logs_created_idx" ON "audit_logs" ("created_at");--> statement-breakpoint
CREATE INDEX "audit_logs_actor_idx" ON "audit_logs" ("actor_id");--> statement-breakpoint
CREATE INDEX "notifications_user_created_idx" ON "notifications" ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "notifications_unread_idx" ON "notifications" ("user_id") WHERE "read_at" is null;--> statement-breakpoint
ALTER TABLE "devices" ADD CONSTRAINT "devices_created_by_user_id_fkey" FOREIGN KEY ("created_by") REFERENCES "user"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "qr_tokens" ADD CONSTRAINT "qr_tokens_redeemed_device_id_devices_id_fkey" FOREIGN KEY ("redeemed_device_id") REFERENCES "devices"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "qr_tokens" ADD CONSTRAINT "qr_tokens_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "visits" ADD CONSTRAINT "visits_booking_id_bookings_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "visits" ADD CONSTRAINT "visits_checked_in_by_user_id_fkey" FOREIGN KEY ("checked_in_by") REFERENCES "user"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "visits" ADD CONSTRAINT "visits_checked_out_by_user_id_fkey" FOREIGN KEY ("checked_out_by") REFERENCES "user"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "visits" ADD CONSTRAINT "visits_check_in_device_id_devices_id_fkey" FOREIGN KEY ("check_in_device_id") REFERENCES "devices"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "visits" ADD CONSTRAINT "visits_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "account" ADD CONSTRAINT "account_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "session" ADD CONSTRAINT "session_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "credit_ledger" ADD CONSTRAINT "credit_ledger_actor_id_user_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "user"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "credit_ledger" ADD CONSTRAINT "credit_ledger_booking_id_bookings_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "credit_ledger" ADD CONSTRAINT "credit_ledger_subscription_id_subscriptions_id_fkey" FOREIGN KEY ("subscription_id") REFERENCES "subscriptions"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_received_by_user_id_fkey" FOREIGN KEY ("received_by") REFERENCES "user"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_subscription_id_subscriptions_id_fkey" FOREIGN KEY ("subscription_id") REFERENCES "subscriptions"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_created_by_user_id_fkey" FOREIGN KEY ("created_by") REFERENCES "user"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_plan_id_plans_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "plans"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_cancelled_by_user_id_fkey" FOREIGN KEY ("cancelled_by") REFERENCES "user"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_created_by_user_id_fkey" FOREIGN KEY ("created_by") REFERENCES "user"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_space_id_spaces_id_fkey" FOREIGN KEY ("space_id") REFERENCES "spaces"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_subscription_id_subscriptions_id_fkey" FOREIGN KEY ("subscription_id") REFERENCES "subscriptions"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "plan_credits" ADD CONSTRAINT "plan_credits_plan_id_plans_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "plans"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "spaces" ADD CONSTRAINT "spaces_space_type_id_space_types_id_fkey" FOREIGN KEY ("space_type_id") REFERENCES "space_types"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_id_user_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "user"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "system_settings" ADD CONSTRAINT "system_settings_updated_by_user_id_fkey" FOREIGN KEY ("updated_by") REFERENCES "user"("id") ON DELETE SET NULL;