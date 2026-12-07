CREATE TYPE "access_direction" AS ENUM('entry', 'exit');--> statement-breakpoint
CREATE TYPE "access_point_mode" AS ENUM('entry', 'exit', 'bidirectional');--> statement-breakpoint
CREATE TYPE "access_result" AS ENUM('granted', 'denied');--> statement-breakpoint
CREATE TYPE "credit_rollover" AS ENUM('none', 'limited', 'full');--> statement-breakpoint
CREATE TYPE "job_status" AS ENUM('queued', 'running', 'succeeded', 'dead');--> statement-breakpoint
CREATE TYPE "location_kind" AS ENUM('site', 'floor', 'zone');--> statement-breakpoint
CREATE TYPE "subscriber_device_status" AS ENUM('pending', 'active', 'revoked');--> statement-breakpoint
ALTER TYPE "access_method" ADD VALUE 'system';--> statement-breakpoint
ALTER TYPE "ledger_reason" ADD VALUE 'expiration';--> statement-breakpoint
ALTER TYPE "ledger_reason" ADD VALUE 'rollover';--> statement-breakpoint
ALTER TYPE "notification_type" ADD VALUE 'device_approved';--> statement-breakpoint
ALTER TYPE "notification_type" ADD VALUE 'device_revoked';--> statement-breakpoint
CREATE TABLE "access_events" (
	"access_point_id" uuid NOT NULL,
	"actor_id" text,
	"deny_reason" text,
	"device_id" uuid,
	"direction" "access_direction" NOT NULL,
	"door_confirmed_at" timestamp with time zone,
	"guest_id" uuid,
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "access_events_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"method" "access_method" NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"qr_token_id" uuid,
	"result" "access_result" NOT NULL,
	"user_id" text,
	"visit_id" uuid,
	CONSTRAINT "access_events_owner_check" CHECK (num_nonnulls("user_id", "guest_id") <= 1 and ("result" = 'denied' or num_nonnulls("user_id", "guest_id") = 1)),
	CONSTRAINT "access_events_reason_check" CHECK (("result" = 'denied') = ("deny_reason" is not null)),
	CONSTRAINT "access_events_door_check" CHECK ("door_confirmed_at" is null or "result" = 'granted')
);
--> statement-breakpoint
CREATE TABLE "subscriber_devices" (
	"approved_at" timestamp with time zone,
	"approved_by" text,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"key_thumbprint" text NOT NULL UNIQUE,
	"label" text NOT NULL,
	"last_used_at" timestamp with time zone,
	"public_key_jwk" jsonb NOT NULL,
	"replaces_id" uuid,
	"revoked_at" timestamp with time zone,
	"revoked_by" text,
	"revoke_reason" text,
	"status" "subscriber_device_status" DEFAULT 'pending'::"subscriber_device_status" NOT NULL,
	"user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "subscriber_devices_id_user_unique" UNIQUE("id","user_id"),
	CONSTRAINT "subscriber_devices_approved_check" CHECK ("status" = 'pending' or "approved_at" is not null),
	CONSTRAINT "subscriber_devices_revoked_check" CHECK (("status" = 'revoked') = ("revoked_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "guests" (
	"anonymized_at" timestamp with time zone,
	"created_by" text,
	"email" text,
	"full_name" text NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"merged_into_id" uuid,
	"notes" text,
	"phone" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "guests_not_merged_into_self" CHECK ("merged_into_id" is null or "merged_into_id" <> "id")
);
--> statement-breakpoint
CREATE TABLE "jobs" (
	"attempts" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"dedupe_key" text NOT NULL UNIQUE,
	"finished_at" timestamp with time zone,
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "jobs_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"kind" text NOT NULL,
	"last_error" text,
	"locked_by" text,
	"locked_until" timestamp with time zone,
	"max_attempts" integer DEFAULT 5 NOT NULL,
	"payload" jsonb DEFAULT '{}' NOT NULL,
	"run_at" timestamp with time zone DEFAULT now() NOT NULL,
	"status" "job_status" DEFAULT 'queued'::"job_status" NOT NULL,
	CONSTRAINT "jobs_attempts_check" CHECK ("attempts" >= 0 and "max_attempts" > 0),
	CONSTRAINT "jobs_lease_check" CHECK (("status" = 'running') = ("locked_until" is not null))
);
--> statement-breakpoint
CREATE TABLE "access_points" (
	"code" text NOT NULL UNIQUE,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"is_active" boolean DEFAULT true NOT NULL,
	"kind" "device_kind" NOT NULL,
	"location_id" uuid NOT NULL,
	"mode" "access_point_mode" NOT NULL,
	"name_ar" text NOT NULL,
	"name_en" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "locations" (
	"code" text NOT NULL UNIQUE,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"is_active" boolean DEFAULT true NOT NULL,
	"kind" "location_kind" NOT NULL,
	"name_ar" text NOT NULL,
	"name_en" text NOT NULL,
	"parent_id" uuid,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "locations_parent_check" CHECK (("kind" = 'site') = ("parent_id" is null))
);
--> statement-breakpoint
ALTER TABLE "devices" ADD COLUMN "access_point_id" uuid;--> statement-breakpoint
ALTER TABLE "qr_tokens" ADD COLUMN "session_id" text;--> statement-breakpoint
ALTER TABLE "qr_tokens" ADD COLUMN "subscriber_device_id" uuid;--> statement-breakpoint
-- QR tokens are 30-second credentials. Tokens issued before device binding cannot be
-- bound to a device, so they are invalidated (deleted) here; none can still be valid.
DELETE FROM "qr_tokens" WHERE "subscriber_device_id" IS NULL;--> statement-breakpoint
ALTER TABLE "qr_tokens" ALTER COLUMN "subscriber_device_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "guest_id" uuid;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "location_id" uuid;--> statement-breakpoint
ALTER TABLE "credit_ledger" ADD COLUMN "expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "credit_ledger" ADD COLUMN "idempotency_key" text;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "booking_id" uuid;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "guest_id" uuid;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "rescheduled_from_id" uuid;--> statement-breakpoint
ALTER TABLE "plan_credits" ADD COLUMN "rollover" "credit_rollover" DEFAULT 'none'::"credit_rollover" NOT NULL;--> statement-breakpoint
ALTER TABLE "plan_credits" ADD COLUMN "rollover_max" integer;--> statement-breakpoint
ALTER TABLE "plan_credits" ADD COLUMN "rollover_valid_days" integer;--> statement-breakpoint
ALTER TABLE "space_types" ADD COLUMN "late_cancellation_restores_credit" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "spaces" ADD COLUMN "location_id" uuid;--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "dedupe_key" text;--> statement-breakpoint
ALTER TABLE "visits" ALTER COLUMN "user_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "payments" ALTER COLUMN "subscription_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "bookings" ALTER COLUMN "user_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_id_guest_unique" UNIQUE("id","guest_id");--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_rescheduled_from_id_key" UNIQUE("rescheduled_from_id");--> statement-breakpoint
ALTER TABLE "credit_ledger" ADD CONSTRAINT "credit_ledger_idempotency_key_key" UNIQUE("idempotency_key");--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_dedupe_key_key" UNIQUE("dedupe_key");--> statement-breakpoint
CREATE UNIQUE INDEX "access_events_qr_granted_idx" ON "access_events" ("qr_token_id") WHERE "qr_token_id" is not null and "result" = 'granted';--> statement-breakpoint
CREATE INDEX "access_events_occurred_idx" ON "access_events" ("occurred_at");--> statement-breakpoint
CREATE INDEX "access_events_point_idx" ON "access_events" ("access_point_id","occurred_at");--> statement-breakpoint
CREATE INDEX "access_events_user_idx" ON "access_events" ("user_id","occurred_at");--> statement-breakpoint
CREATE INDEX "devices_access_point_idx" ON "devices" ("access_point_id");--> statement-breakpoint
CREATE INDEX "qr_tokens_subscriber_device_idx" ON "qr_tokens" ("subscriber_device_id");--> statement-breakpoint
CREATE INDEX "subscriber_devices_user_idx" ON "subscriber_devices" ("user_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "visits_one_open_per_guest_idx" ON "visits" ("guest_id") WHERE "checked_out_at" is null;--> statement-breakpoint
CREATE INDEX "visits_guest_checked_in_idx" ON "visits" ("guest_id","checked_in_at");--> statement-breakpoint
CREATE INDEX "visits_open_location_idx" ON "visits" ("location_id") WHERE "checked_out_at" is null;--> statement-breakpoint
CREATE INDEX "payments_booking_idx" ON "payments" ("booking_id");--> statement-breakpoint
CREATE INDEX "bookings_guest_starts_idx" ON "bookings" ("guest_id","starts_at");--> statement-breakpoint
CREATE UNIQUE INDEX "guests_phone_live_idx" ON "guests" ("phone") WHERE "phone" is not null and "merged_into_id" is null and "anonymized_at" is null;--> statement-breakpoint
CREATE INDEX "guests_name_idx" ON "guests" ("full_name");--> statement-breakpoint
CREATE INDEX "jobs_due_idx" ON "jobs" ("status","run_at");--> statement-breakpoint
CREATE INDEX "access_points_location_idx" ON "access_points" ("location_id");--> statement-breakpoint
CREATE INDEX "locations_parent_idx" ON "locations" ("parent_id");--> statement-breakpoint
ALTER TABLE "access_events" ADD CONSTRAINT "access_events_access_point_id_access_points_id_fkey" FOREIGN KEY ("access_point_id") REFERENCES "access_points"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "access_events" ADD CONSTRAINT "access_events_actor_id_user_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "user"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "access_events" ADD CONSTRAINT "access_events_device_id_devices_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "access_events" ADD CONSTRAINT "access_events_guest_id_guests_id_fkey" FOREIGN KEY ("guest_id") REFERENCES "guests"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "access_events" ADD CONSTRAINT "access_events_qr_token_id_qr_tokens_id_fkey" FOREIGN KEY ("qr_token_id") REFERENCES "qr_tokens"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "access_events" ADD CONSTRAINT "access_events_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "access_events" ADD CONSTRAINT "access_events_visit_id_visits_id_fkey" FOREIGN KEY ("visit_id") REFERENCES "visits"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "devices" ADD CONSTRAINT "devices_access_point_id_access_points_id_fkey" FOREIGN KEY ("access_point_id") REFERENCES "access_points"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "qr_tokens" ADD CONSTRAINT "qr_tokens_session_id_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "session"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "qr_tokens" ADD CONSTRAINT "qr_tokens_subscriber_device_fkey" FOREIGN KEY ("subscriber_device_id","user_id") REFERENCES "subscriber_devices"("id","user_id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "subscriber_devices" ADD CONSTRAINT "subscriber_devices_approved_by_user_id_fkey" FOREIGN KEY ("approved_by") REFERENCES "user"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "subscriber_devices" ADD CONSTRAINT "subscriber_devices_revoked_by_user_id_fkey" FOREIGN KEY ("revoked_by") REFERENCES "user"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "subscriber_devices" ADD CONSTRAINT "subscriber_devices_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "subscriber_devices" ADD CONSTRAINT "subscriber_devices_replaces_fkey" FOREIGN KEY ("replaces_id") REFERENCES "subscriber_devices"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "visits" ADD CONSTRAINT "visits_guest_id_guests_id_fkey" FOREIGN KEY ("guest_id") REFERENCES "guests"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "visits" ADD CONSTRAINT "visits_location_id_locations_id_fkey" FOREIGN KEY ("location_id") REFERENCES "locations"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "visits" ADD CONSTRAINT "visits_booking_guest_fkey" FOREIGN KEY ("booking_id","guest_id") REFERENCES "bookings"("id","guest_id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_booking_id_bookings_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_guest_id_guests_id_fkey" FOREIGN KEY ("guest_id") REFERENCES "guests"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_rescheduled_from_fkey" FOREIGN KEY ("rescheduled_from_id") REFERENCES "bookings"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "spaces" ADD CONSTRAINT "spaces_location_id_locations_id_fkey" FOREIGN KEY ("location_id") REFERENCES "locations"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "guests" ADD CONSTRAINT "guests_created_by_user_id_fkey" FOREIGN KEY ("created_by") REFERENCES "user"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "guests" ADD CONSTRAINT "guests_merged_into_id_guests_id_fkey" FOREIGN KEY ("merged_into_id") REFERENCES "guests"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "access_points" ADD CONSTRAINT "access_points_location_id_locations_id_fkey" FOREIGN KEY ("location_id") REFERENCES "locations"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "locations" ADD CONSTRAINT "locations_parent_id_locations_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "locations"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "visits" ADD CONSTRAINT "visits_one_owner_check" CHECK (num_nonnulls("user_id", "guest_id") = 1);--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_one_target_check" CHECK (num_nonnulls("subscription_id", "booking_id") = 1);--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_one_owner_check" CHECK (num_nonnulls("user_id", "guest_id") = 1);--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_guest_no_subscription_check" CHECK ("guest_id" is null or "subscription_id" is null);--> statement-breakpoint
ALTER TABLE "plan_credits" ADD CONSTRAINT "plan_credits_rollover_check" CHECK (("rollover" = 'limited') = ("rollover_max" is not null) and ("rollover_max" is null or "rollover_max" > 0) and ("rollover_valid_days" is null or ("rollover" <> 'none' and "rollover_valid_days" > 0)));
--> statement-breakpoint
-- ===== Custom integrity rules (not expressible in Drizzle) =====
-- Guests: same per-type overlap rule as registered users.
ALTER TABLE "bookings"
	ADD CONSTRAINT "bookings_no_guest_overlap"
	EXCLUDE USING gist (
		"guest_id" WITH =,
		"space_type_id" WITH =,
		tstzrange("starts_at", "ends_at", '[)') WITH &&
	) WHERE ("status" IN ('confirmed', 'checked_in'));
--> statement-breakpoint
-- Peak number of simultaneous active bookings of a space within [p_from, p_to).
-- The peak of half-open intervals is reached at p_from or at a booking start inside the range.
CREATE OR REPLACE FUNCTION space_peak_occupancy(
	p_space_id uuid, p_from timestamptz, p_to timestamptz, p_exclude_id uuid DEFAULT NULL
) RETURNS integer
LANGUAGE sql STABLE AS $$
	WITH others AS (
		SELECT tstzrange(starts_at, ends_at, '[)') AS period
		FROM bookings
		WHERE space_id = p_space_id
			AND (p_exclude_id IS NULL OR id <> p_exclude_id)
			AND status IN ('confirmed', 'checked_in')
			AND tstzrange(starts_at, ends_at, '[)') && tstzrange(p_from, p_to, '[)')
	), points AS (
		SELECT p_from AS at
		UNION
		SELECT lower(period) FROM others WHERE lower(period) > p_from
	)
	SELECT coalesce(max((SELECT count(*) FROM others WHERE others.period @> points.at)), 0)::integer
	FROM points;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION enforce_booking_capacity() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
	space_capacity integer;
BEGIN
	IF NEW.ends_at <= NEW.starts_at OR NEW.status NOT IN ('confirmed', 'checked_in') THEN
		RETURN NEW;
	END IF;
	IF TG_OP = 'UPDATE'
		AND OLD.status IN ('confirmed', 'checked_in')
		AND NEW.space_id = OLD.space_id
		AND NEW.starts_at = OLD.starts_at
		AND NEW.ends_at = OLD.ends_at THEN
		RETURN NEW;
	END IF;
	-- Lock order: the space row is the only lock taken here, so bookings of one space serialize.
	SELECT capacity INTO space_capacity FROM spaces WHERE id = NEW.space_id AND is_active FOR UPDATE;
	IF space_capacity IS NULL THEN
		RAISE EXCEPTION 'space % is not bookable', NEW.space_id
			USING ERRCODE = 'check_violation', CONSTRAINT = 'bookings_space_active';
	END IF;
	IF space_peak_occupancy(NEW.space_id, NEW.starts_at, NEW.ends_at, NEW.id) >= space_capacity THEN
		RAISE EXCEPTION 'space % is full for the requested period', NEW.space_id
			USING ERRCODE = 'exclusion_violation', CONSTRAINT = 'bookings_capacity';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
-- Capacity cannot drop below, and a space cannot be deactivated under, current or future
-- active bookings: those bookings must be moved or cancelled first (explicit admin workflow).
CREATE OR REPLACE FUNCTION enforce_space_capacity_change() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
	peak integer;
BEGIN
	IF NEW.capacity >= OLD.capacity AND (NEW.is_active OR NOT OLD.is_active) THEN
		RETURN NEW;
	END IF;
	peak := space_peak_occupancy(NEW.id, now(), 'infinity'::timestamptz);
	IF NOT NEW.is_active AND peak > 0 THEN
		RAISE EXCEPTION 'space % still has active bookings', NEW.id
			USING ERRCODE = 'check_violation', CONSTRAINT = 'spaces_has_active_bookings';
	END IF;
	IF peak > NEW.capacity THEN
		RAISE EXCEPTION 'space % has % simultaneous bookings, above capacity %', NEW.id, peak, NEW.capacity
			USING ERRCODE = 'check_violation', CONSTRAINT = 'spaces_capacity_below_bookings';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER spaces_capacity_change_guard
	BEFORE UPDATE OF capacity, is_active ON "spaces"
	FOR EACH ROW EXECUTE FUNCTION enforce_space_capacity_change();
--> statement-breakpoint
-- Booking lifecycle: confirmed -> checked_in | cancelled | no_show; checked_in -> completed | expired.
-- Owner and payer never change; time/space may only change while confirmed.
CREATE OR REPLACE FUNCTION enforce_booking_transition() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
	IF NEW.user_id IS DISTINCT FROM OLD.user_id
		OR NEW.guest_id IS DISTINCT FROM OLD.guest_id
		OR NEW.subscription_id IS DISTINCT FROM OLD.subscription_id
		OR NEW.rescheduled_from_id IS DISTINCT FROM OLD.rescheduled_from_id THEN
		RAISE EXCEPTION 'booking owner and payer are immutable'
			USING ERRCODE = 'check_violation', CONSTRAINT = 'bookings_immutable_owner';
	END IF;
	IF (NEW.starts_at, NEW.ends_at, NEW.space_id) IS DISTINCT FROM (OLD.starts_at, OLD.ends_at, OLD.space_id)
		AND NOT (OLD.status = 'confirmed' AND NEW.status = 'confirmed') THEN
		RAISE EXCEPTION 'only confirmed bookings can be moved'
			USING ERRCODE = 'check_violation', CONSTRAINT = 'bookings_status_transition';
	END IF;
	IF NEW.status <> OLD.status AND NOT (
		(OLD.status = 'confirmed' AND NEW.status IN ('checked_in', 'cancelled', 'no_show'))
		OR (OLD.status = 'checked_in' AND NEW.status IN ('completed', 'expired'))
	) THEN
		RAISE EXCEPTION 'booking cannot go from % to %', OLD.status, NEW.status
			USING ERRCODE = 'check_violation', CONSTRAINT = 'bookings_status_transition';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER bookings_transition_guard
	BEFORE UPDATE ON "bookings"
	FOR EACH ROW EXECUTE FUNCTION enforce_booking_transition();
--> statement-breakpoint
-- Subscription lifecycle (renewal is a new row, never a status).
CREATE OR REPLACE FUNCTION enforce_subscription_transition() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
	IF NEW.user_id <> OLD.user_id OR NEW.plan_id <> OLD.plan_id
		OR NEW.price_dirham <> OLD.price_dirham OR NEW.plan_snapshot <> OLD.plan_snapshot
		OR NEW.renewed_from_id IS DISTINCT FROM OLD.renewed_from_id THEN
		RAISE EXCEPTION 'subscription owner, plan, price and snapshot are immutable'
			USING ERRCODE = 'check_violation', CONSTRAINT = 'subscriptions_immutable_terms';
	END IF;
	IF NEW.status <> OLD.status AND NOT (
		(OLD.status = 'pending_payment' AND NEW.status IN ('active', 'cancelled'))
		OR (OLD.status = 'active' AND NEW.status IN ('suspended', 'expired', 'cancelled'))
		OR (OLD.status = 'suspended' AND NEW.status IN ('active', 'expired', 'cancelled'))
	) THEN
		RAISE EXCEPTION 'subscription cannot go from % to %', OLD.status, NEW.status
			USING ERRCODE = 'check_violation', CONSTRAINT = 'subscriptions_status_transition';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER subscriptions_transition_guard
	BEFORE UPDATE ON "subscriptions"
	FOR EACH ROW EXECUTE FUNCTION enforce_subscription_transition();
--> statement-breakpoint
-- Visit lifecycle: open -> closed once; owner and entry facts never change.
CREATE OR REPLACE FUNCTION enforce_visit_transition() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
	IF NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.guest_id IS DISTINCT FROM OLD.guest_id
		OR NEW.checked_in_at <> OLD.checked_in_at OR NEW.check_in_method <> OLD.check_in_method
		OR (OLD.checked_out_at IS NOT NULL AND (
			NEW.checked_out_at IS DISTINCT FROM OLD.checked_out_at
			OR NEW.check_out_method IS DISTINCT FROM OLD.check_out_method)) THEN
		RAISE EXCEPTION 'visit history is immutable'
			USING ERRCODE = 'check_violation', CONSTRAINT = 'visits_immutable';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER visits_transition_guard
	BEFORE UPDATE ON "visits"
	FOR EACH ROW EXECUTE FUNCTION enforce_visit_transition();
--> statement-breakpoint
-- Ledger entry rules: sign per reason; a restoration (reversal) needs its booking, cannot exceed
-- what that booking consumed, and only lands on a live subscription (expired credit stays expired).
CREATE OR REPLACE FUNCTION enforce_credit_entry() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
	consumed bigint;
	sub_status text;
BEGIN
	IF (NEW.reason IN ('grant', 'renewal', 'rollover', 'reversal') AND NEW.delta <= 0)
		OR (NEW.reason IN ('usage', 'expiration') AND NEW.delta >= 0) THEN
		RAISE EXCEPTION 'invalid sign % for ledger reason %', NEW.delta, NEW.reason
			USING ERRCODE = 'check_violation', CONSTRAINT = 'credit_ledger_reason_sign';
	END IF;
	IF NEW.reason = 'reversal' THEN
		IF NEW.booking_id IS NULL THEN
			RAISE EXCEPTION 'a credit restoration must reference its booking'
				USING ERRCODE = 'check_violation', CONSTRAINT = 'credit_ledger_reversal_bound';
		END IF;
		SELECT status::text INTO sub_status FROM subscriptions WHERE id = NEW.subscription_id;
		IF sub_status NOT IN ('active', 'suspended') THEN
			RAISE EXCEPTION 'credits of a % subscription cannot be restored', sub_status
				USING ERRCODE = 'check_violation', CONSTRAINT = 'credit_ledger_reversal_bound';
		END IF;
		SELECT coalesce(-sum(delta), 0) INTO consumed FROM credit_ledger
		WHERE booking_id = NEW.booking_id AND credit_type = NEW.credit_type AND reason = 'usage';
		IF NEW.delta > consumed THEN
			RAISE EXCEPTION 'restoration % exceeds consumption %', NEW.delta, consumed
				USING ERRCODE = 'check_violation', CONSTRAINT = 'credit_ledger_reversal_bound';
		END IF;
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER credit_ledger_entry_guard
	BEFORE INSERT ON "credit_ledger"
	FOR EACH ROW EXECUTE FUNCTION enforce_credit_entry();
--> statement-breakpoint
-- Subscriber devices: at most `access.maxSubscriberDevices` (default 1) active per person;
-- revoked is final. Locks the user row so concurrent approvals serialize.
CREATE OR REPLACE FUNCTION enforce_subscriber_device_rules() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
	max_devices integer;
	active_count integer;
BEGIN
	IF TG_OP = 'UPDATE' AND OLD.status = 'revoked' AND NEW.status <> 'revoked' THEN
		RAISE EXCEPTION 'a revoked device cannot be reactivated'
			USING ERRCODE = 'check_violation', CONSTRAINT = 'subscriber_devices_revoked_final';
	END IF;
	IF NEW.status = 'active' AND (TG_OP = 'INSERT' OR OLD.status <> 'active') THEN
		PERFORM 1 FROM "user" WHERE id = NEW.user_id FOR UPDATE;
		SELECT coalesce((SELECT (value #>> '{}')::integer FROM system_settings
			WHERE key = 'access.maxSubscriberDevices'), 1) INTO max_devices;
		SELECT count(*) INTO active_count FROM subscriber_devices
		WHERE user_id = NEW.user_id AND status = 'active' AND id <> NEW.id;
		IF active_count >= max_devices THEN
			RAISE EXCEPTION 'device limit % reached', max_devices
				USING ERRCODE = 'check_violation', CONSTRAINT = 'subscriber_devices_limit';
		END IF;
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER subscriber_devices_rules
	BEFORE INSERT OR UPDATE OF status ON "subscriber_devices"
	FOR EACH ROW EXECUTE FUNCTION enforce_subscriber_device_rules();
--> statement-breakpoint
-- QR tokens: issued only for an active device; redeemed once, before expiry, while the
-- device is still active. Revoking a device therefore invalidates its tokens immediately.
CREATE OR REPLACE FUNCTION enforce_qr_token_rules() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
	device_status text;
BEGIN
	IF TG_OP = 'UPDATE' THEN
		IF NEW.token_hash <> OLD.token_hash OR NEW.user_id <> OLD.user_id
			OR NEW.subscriber_device_id <> OLD.subscriber_device_id
			OR NEW.expires_at <> OLD.expires_at OR NEW.issued_at <> OLD.issued_at THEN
			RAISE EXCEPTION 'QR token is immutable'
				USING ERRCODE = 'check_violation', CONSTRAINT = 'qr_tokens_immutable';
		END IF;
		IF OLD.redeemed_at IS NOT NULL THEN
			RAISE EXCEPTION 'QR token already used'
				USING ERRCODE = 'check_violation', CONSTRAINT = 'qr_tokens_replay';
		END IF;
		IF NEW.redeemed_at IS NULL THEN
			RETURN NEW;
		END IF;
		IF OLD.expires_at <= now() THEN
			RAISE EXCEPTION 'QR token expired'
				USING ERRCODE = 'check_violation', CONSTRAINT = 'qr_tokens_expired';
		END IF;
	END IF;
	SELECT status::text INTO device_status FROM subscriber_devices
	WHERE id = NEW.subscriber_device_id FOR SHARE;
	IF device_status IS DISTINCT FROM 'active' THEN
		RAISE EXCEPTION 'subscriber device is not active'
			USING ERRCODE = 'check_violation', CONSTRAINT = 'qr_tokens_device_inactive';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER qr_tokens_rules
	BEFORE INSERT OR UPDATE ON "qr_tokens"
	FOR EACH ROW EXECUTE FUNCTION enforce_qr_token_rules();
--> statement-breakpoint
-- Access events are append-only, except recording verified door feedback once.
CREATE OR REPLACE FUNCTION enforce_access_event_append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
	IF TG_OP = 'UPDATE' AND OLD.door_confirmed_at IS NULL AND NEW.door_confirmed_at IS NOT NULL
		AND (to_jsonb(NEW) - 'door_confirmed_at') = (to_jsonb(OLD) - 'door_confirmed_at') THEN
		RETURN NEW;
	END IF;
	RAISE EXCEPTION 'access_events is append-only'
		USING ERRCODE = 'insufficient_privilege';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER access_events_append_only
	BEFORE UPDATE OR DELETE ON "access_events"
	FOR EACH ROW EXECUTE FUNCTION enforce_access_event_append_only();
