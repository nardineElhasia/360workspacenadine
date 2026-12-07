CREATE TYPE "billing_rounding" AS ENUM('half_up', 'up', 'down');--> statement-breakpoint
CREATE TYPE "charge_adjustment_kind" AS ENUM('discount', 'waiver', 'correction');--> statement-breakpoint
CREATE TYPE "charge_kind" AS ENUM('overtime', 'day_pass', 'room_fee');--> statement-breakpoint
CREATE TYPE "offline_operation_kind" AS ENUM('entry', 'exit');--> statement-breakpoint
CREATE TYPE "offline_operation_status" AS ENUM('applied', 'review', 'rejected');--> statement-breakpoint
CREATE TYPE "overtime_end_reason" AS ENUM('exit', 'vacated', 'staff', 'cap');--> statement-breakpoint
CREATE TYPE "overtime_status" AS ENUM('running', 'closed', 'review');--> statement-breakpoint
CREATE TABLE "attendance_corrections" (
	"actor_id" text NOT NULL,
	"booking_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"field" text NOT NULL,
	"financial_delta_dirham" integer,
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "attendance_corrections_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"new_value" timestamp with time zone NOT NULL,
	"old_value" timestamp with time zone,
	"reason" text NOT NULL,
	"visit_id" uuid,
	CONSTRAINT "attendance_corrections_target_check" CHECK (num_nonnulls("visit_id", "booking_id") = 1),
	CONSTRAINT "attendance_corrections_field_check" CHECK ("field" in ('checked_in_at', 'checked_out_at')),
	CONSTRAINT "attendance_corrections_reason_check" CHECK (length(trim("reason")) >= 3)
);
--> statement-breakpoint
CREATE TABLE "offline_operations" (
	"device_id" uuid NOT NULL,
	"guest_id" uuid,
	"id" uuid PRIMARY KEY,
	"kind" "offline_operation_kind" NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolution" text,
	"resolved_at" timestamp with time zone,
	"resolved_by" text,
	"review_reason" text,
	"staff_id" text NOT NULL,
	"status" "offline_operation_status" NOT NULL,
	"user_id" text,
	"visit_id" uuid,
	CONSTRAINT "offline_operations_one_owner_check" CHECK (num_nonnulls("user_id", "guest_id") = 1),
	CONSTRAINT "offline_operations_review_check" CHECK (("status" = 'applied') or "review_reason" is not null)
);
--> statement-breakpoint
CREATE TABLE "charge_adjustments" (
	"actor_id" text NOT NULL,
	"charge_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"delta_dirham" integer NOT NULL,
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "charge_adjustments_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"idempotency_key" text UNIQUE,
	"kind" "charge_adjustment_kind" NOT NULL,
	"reason" text NOT NULL,
	CONSTRAINT "charge_adjustments_delta_check" CHECK ("delta_dirham" <> 0),
	CONSTRAINT "charge_adjustments_kind_sign_check" CHECK ("kind" = 'correction' or "delta_dirham" < 0)
);
--> statement-breakpoint
CREATE TABLE "charges" (
	"amount_dirham" integer NOT NULL,
	"approved_at" timestamp with time zone,
	"approved_by" text,
	"booking_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"description" text NOT NULL,
	"guest_id" uuid,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"kind" "charge_kind" NOT NULL,
	"overtime_session_id" uuid UNIQUE,
	"requires_review" boolean DEFAULT false NOT NULL,
	"user_id" text,
	CONSTRAINT "charges_amount_check" CHECK ("amount_dirham" >= 0),
	CONSTRAINT "charges_one_owner_check" CHECK (num_nonnulls("user_id", "guest_id") = 1),
	CONSTRAINT "charges_approval_check" CHECK (("approved_at" is null) = ("approved_by" is null))
);
--> statement-breakpoint
CREATE TABLE "overtime_policies" (
	"auto_charge_cap_dirham" integer,
	"created_by" text,
	"grace_minutes" integer DEFAULT 0 NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"is_active" boolean DEFAULT true NOT NULL,
	"max_extension_minutes" integer,
	"name" text NOT NULL,
	"notice_minutes" integer DEFAULT 15 NOT NULL,
	"plan_id" uuid,
	"priority" integer DEFAULT 0 NOT NULL,
	"rate_dirham_per_hour" integer NOT NULL,
	"rounding" "billing_rounding" DEFAULT 'half_up'::"billing_rounding" NOT NULL,
	"space_type_id" uuid,
	"unit_minutes" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "overtime_policies_rate_check" CHECK ("rate_dirham_per_hour" > 0),
	CONSTRAINT "overtime_policies_unit_check" CHECK ("unit_minutes" in (1, 5, 15, 30)),
	CONSTRAINT "overtime_policies_minutes_check" CHECK ("grace_minutes" >= 0 and "notice_minutes" >= 0 and ("max_extension_minutes" is null or "max_extension_minutes" > 0)),
	CONSTRAINT "overtime_policies_cap_check" CHECK ("auto_charge_cap_dirham" is null or "auto_charge_cap_dirham" > 0)
);
--> statement-breakpoint
CREATE TABLE "overtime_sessions" (
	"amount_dirham" integer,
	"billable_minutes" integer,
	"billing_starts_at" timestamp with time zone NOT NULL,
	"booking_id" uuid NOT NULL,
	"ended_at" timestamp with time zone,
	"ended_by" text,
	"end_reason" "overtime_end_reason",
	"guest_id" uuid,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"scheduled_end_at" timestamp with time zone NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"status" "overtime_status" DEFAULT 'running'::"overtime_status" NOT NULL,
	"terms" jsonb NOT NULL,
	"unauthorized_since" timestamp with time zone,
	"user_id" text,
	CONSTRAINT "overtime_sessions_one_owner_check" CHECK (num_nonnulls("user_id", "guest_id") = 1),
	CONSTRAINT "overtime_sessions_end_check" CHECK (("status" = 'running') = ("ended_at" is null) and ("ended_at" is null or "ended_at" >= "scheduled_end_at") and ("ended_at" is null) = ("end_reason" is null) and ("ended_at" is null) = ("amount_dirham" is null)),
	CONSTRAINT "overtime_sessions_billing_check" CHECK ("billing_starts_at" >= "scheduled_end_at")
);
--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "charge_id" uuid;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "checked_in_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "checked_out_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "original_ends_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "overtime_terms" jsonb;--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "delivered_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "attendance_corrections_visit_idx" ON "attendance_corrections" ("visit_id");--> statement-breakpoint
CREATE INDEX "offline_operations_status_idx" ON "offline_operations" ("status","received_at");--> statement-breakpoint
CREATE INDEX "charge_adjustments_charge_idx" ON "charge_adjustments" ("charge_id");--> statement-breakpoint
CREATE INDEX "charges_user_idx" ON "charges" ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "charges_guest_idx" ON "charges" ("guest_id","created_at");--> statement-breakpoint
CREATE INDEX "charges_booking_idx" ON "charges" ("booking_id");--> statement-breakpoint
CREATE INDEX "payments_charge_idx" ON "payments" ("charge_id");--> statement-breakpoint
CREATE UNIQUE INDEX "overtime_sessions_booking_idx" ON "overtime_sessions" ("booking_id");--> statement-breakpoint
CREATE INDEX "overtime_sessions_running_idx" ON "overtime_sessions" ("status") WHERE "status" = 'running';--> statement-breakpoint
ALTER TABLE "attendance_corrections" ADD CONSTRAINT "attendance_corrections_actor_id_user_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "user"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "attendance_corrections" ADD CONSTRAINT "attendance_corrections_booking_id_bookings_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "attendance_corrections" ADD CONSTRAINT "attendance_corrections_visit_id_visits_id_fkey" FOREIGN KEY ("visit_id") REFERENCES "visits"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "offline_operations" ADD CONSTRAINT "offline_operations_device_id_devices_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "offline_operations" ADD CONSTRAINT "offline_operations_guest_id_guests_id_fkey" FOREIGN KEY ("guest_id") REFERENCES "guests"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "offline_operations" ADD CONSTRAINT "offline_operations_resolved_by_user_id_fkey" FOREIGN KEY ("resolved_by") REFERENCES "user"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "offline_operations" ADD CONSTRAINT "offline_operations_staff_id_user_id_fkey" FOREIGN KEY ("staff_id") REFERENCES "user"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "offline_operations" ADD CONSTRAINT "offline_operations_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "offline_operations" ADD CONSTRAINT "offline_operations_visit_id_visits_id_fkey" FOREIGN KEY ("visit_id") REFERENCES "visits"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "charge_adjustments" ADD CONSTRAINT "charge_adjustments_actor_id_user_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "user"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "charge_adjustments" ADD CONSTRAINT "charge_adjustments_charge_id_charges_id_fkey" FOREIGN KEY ("charge_id") REFERENCES "charges"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "charges" ADD CONSTRAINT "charges_approved_by_user_id_fkey" FOREIGN KEY ("approved_by") REFERENCES "user"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "charges" ADD CONSTRAINT "charges_booking_id_bookings_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "charges" ADD CONSTRAINT "charges_created_by_user_id_fkey" FOREIGN KEY ("created_by") REFERENCES "user"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "charges" ADD CONSTRAINT "charges_guest_id_guests_id_fkey" FOREIGN KEY ("guest_id") REFERENCES "guests"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "charges" ADD CONSTRAINT "charges_overtime_session_id_overtime_sessions_id_fkey" FOREIGN KEY ("overtime_session_id") REFERENCES "overtime_sessions"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "charges" ADD CONSTRAINT "charges_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_charge_id_charges_id_fkey" FOREIGN KEY ("charge_id") REFERENCES "charges"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "overtime_policies" ADD CONSTRAINT "overtime_policies_created_by_user_id_fkey" FOREIGN KEY ("created_by") REFERENCES "user"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "overtime_policies" ADD CONSTRAINT "overtime_policies_plan_id_plans_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "plans"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "overtime_policies" ADD CONSTRAINT "overtime_policies_space_type_id_space_types_id_fkey" FOREIGN KEY ("space_type_id") REFERENCES "space_types"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "overtime_sessions" ADD CONSTRAINT "overtime_sessions_booking_id_bookings_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "overtime_sessions" ADD CONSTRAINT "overtime_sessions_ended_by_user_id_fkey" FOREIGN KEY ("ended_by") REFERENCES "user"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "overtime_sessions" ADD CONSTRAINT "overtime_sessions_guest_id_guests_id_fkey" FOREIGN KEY ("guest_id") REFERENCES "guests"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "overtime_sessions" ADD CONSTRAINT "overtime_sessions_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "payments" DROP CONSTRAINT "payments_one_target_check", ADD CONSTRAINT "payments_one_target_check" CHECK (num_nonnulls("subscription_id", "booking_id", "charge_id") = 1);--> statement-breakpoint
-- Append-only history tables.
CREATE TRIGGER charge_adjustments_append_only
	BEFORE UPDATE OR DELETE ON "charge_adjustments"
	FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER attendance_corrections_append_only
	BEFORE UPDATE OR DELETE ON "attendance_corrections"
	FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
--> statement-breakpoint
-- Booking lifecycle, extended: a checked-in booking may only be extended (later end, same
-- start and space; original end kept once); terms are frozen; presence times change only
-- through an attendance correction written in the same transaction.
CREATE OR REPLACE FUNCTION enforce_booking_transition() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
	moved boolean := (NEW.starts_at, NEW.ends_at, NEW.space_id) IS DISTINCT FROM (OLD.starts_at, OLD.ends_at, OLD.space_id);
BEGIN
	IF NEW.user_id IS DISTINCT FROM OLD.user_id
		OR NEW.guest_id IS DISTINCT FROM OLD.guest_id
		OR NEW.subscription_id IS DISTINCT FROM OLD.subscription_id
		OR NEW.rescheduled_from_id IS DISTINCT FROM OLD.rescheduled_from_id
		OR NEW.overtime_terms IS DISTINCT FROM OLD.overtime_terms THEN
		RAISE EXCEPTION 'booking owner, payer and overtime terms are immutable'
			USING ERRCODE = 'check_violation', CONSTRAINT = 'bookings_immutable_owner';
	END IF;
	IF OLD.original_ends_at IS NOT NULL AND NEW.original_ends_at IS DISTINCT FROM OLD.original_ends_at THEN
		RAISE EXCEPTION 'the original end of a booking is set once'
			USING ERRCODE = 'check_violation', CONSTRAINT = 'bookings_status_transition';
	END IF;
	IF moved AND NOT (
		(OLD.status = 'confirmed' AND NEW.status = 'confirmed')
		OR (OLD.status = 'checked_in' AND NEW.status = 'checked_in'
			AND NEW.starts_at = OLD.starts_at AND NEW.space_id = OLD.space_id
			AND NEW.ends_at > OLD.ends_at
			AND NEW.original_ends_at = coalesce(OLD.original_ends_at, OLD.ends_at))
	) THEN
		RAISE EXCEPTION 'only confirmed bookings can be moved; checked-in bookings can only be extended'
			USING ERRCODE = 'check_violation', CONSTRAINT = 'bookings_status_transition';
	END IF;
	IF NEW.status <> OLD.status AND NOT (
		(OLD.status = 'confirmed' AND NEW.status IN ('checked_in', 'cancelled', 'no_show'))
		OR (OLD.status = 'checked_in' AND NEW.status IN ('completed', 'expired'))
	) THEN
		RAISE EXCEPTION 'booking cannot go from % to %', OLD.status, NEW.status
			USING ERRCODE = 'check_violation', CONSTRAINT = 'bookings_status_transition';
	END IF;
	IF (OLD.checked_in_at IS NOT NULL AND NEW.checked_in_at IS DISTINCT FROM OLD.checked_in_at
			AND NOT EXISTS (SELECT 1 FROM attendance_corrections c WHERE c.booking_id = NEW.id
				AND c.field = 'checked_in_at' AND c.new_value = NEW.checked_in_at AND c.created_at = now()))
		OR (OLD.checked_out_at IS NOT NULL AND NEW.checked_out_at IS DISTINCT FROM OLD.checked_out_at
			AND NOT EXISTS (SELECT 1 FROM attendance_corrections c WHERE c.booking_id = NEW.id
				AND c.field = 'checked_out_at' AND c.new_value = NEW.checked_out_at AND c.created_at = now())) THEN
		RAISE EXCEPTION 'presence times change only through an audited correction'
			USING ERRCODE = 'check_violation', CONSTRAINT = 'attendance_correction_required';
	END IF;
	IF NEW.checked_out_at IS NOT NULL AND NEW.checked_in_at IS NOT NULL AND NEW.checked_out_at < NEW.checked_in_at THEN
		RAISE EXCEPTION 'check-out before check-in'
			USING ERRCODE = 'check_violation', CONSTRAINT = 'attendance_times_order';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
-- Visit history is immutable except audited corrections recorded in the same transaction.
CREATE OR REPLACE FUNCTION enforce_visit_transition() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
	IF NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.guest_id IS DISTINCT FROM OLD.guest_id
		OR NEW.check_in_method <> OLD.check_in_method
		OR (OLD.checked_out_at IS NOT NULL AND NEW.check_out_method IS DISTINCT FROM OLD.check_out_method) THEN
		RAISE EXCEPTION 'visit history is immutable'
			USING ERRCODE = 'check_violation', CONSTRAINT = 'visits_immutable';
	END IF;
	IF (NEW.checked_in_at <> OLD.checked_in_at
			AND NOT EXISTS (SELECT 1 FROM attendance_corrections c WHERE c.visit_id = NEW.id
				AND c.field = 'checked_in_at' AND c.new_value = NEW.checked_in_at AND c.created_at = now()))
		OR (OLD.checked_out_at IS NOT NULL AND NEW.checked_out_at IS DISTINCT FROM OLD.checked_out_at
			AND NOT EXISTS (SELECT 1 FROM attendance_corrections c WHERE c.visit_id = NEW.id
				AND c.field = 'checked_out_at' AND c.new_value = NEW.checked_out_at AND c.created_at = now())) THEN
		RAISE EXCEPTION 'visit history is immutable'
			USING ERRCODE = 'check_violation', CONSTRAINT = 'visits_immutable';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
-- Overtime sessions: identity and terms frozen; running -> closed | review once; a finished
-- session changes only with a booking presence correction in the same transaction.
CREATE OR REPLACE FUNCTION enforce_overtime_session() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
	IF NEW.booking_id <> OLD.booking_id OR NEW.terms <> OLD.terms
		OR NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.guest_id IS DISTINCT FROM OLD.guest_id
		OR NEW.scheduled_end_at <> OLD.scheduled_end_at OR NEW.billing_starts_at <> OLD.billing_starts_at THEN
		RAISE EXCEPTION 'overtime terms are immutable'
			USING ERRCODE = 'check_violation', CONSTRAINT = 'overtime_sessions_immutable';
	END IF;
	IF OLD.status <> 'running' AND (NEW.status = 'running' OR
		(NEW.ended_at, NEW.amount_dirham, NEW.billable_minutes) IS DISTINCT FROM (OLD.ended_at, OLD.amount_dirham, OLD.billable_minutes))
		AND NOT EXISTS (SELECT 1 FROM attendance_corrections c WHERE c.booking_id = NEW.booking_id AND c.created_at = now()) THEN
		RAISE EXCEPTION 'a finished overtime session changes only through an audited correction'
			USING ERRCODE = 'check_violation', CONSTRAINT = 'overtime_sessions_immutable';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER overtime_sessions_guard
	BEFORE UPDATE ON "overtime_sessions"
	FOR EACH ROW EXECUTE FUNCTION enforce_overtime_session();
--> statement-breakpoint
CREATE TRIGGER overtime_sessions_no_delete
	BEFORE DELETE ON "overtime_sessions"
	FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
--> statement-breakpoint
-- Charges: the amount due never changes (adjustments do); approval is recorded once.
CREATE OR REPLACE FUNCTION enforce_charge_update() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
	IF (NEW.amount_dirham, NEW.kind, NEW.user_id, NEW.guest_id, NEW.booking_id, NEW.overtime_session_id, NEW.requires_review)
		IS DISTINCT FROM (OLD.amount_dirham, OLD.kind, OLD.user_id, OLD.guest_id, OLD.booking_id, OLD.overtime_session_id, OLD.requires_review)
		OR (OLD.approved_at IS NOT NULL AND (NEW.approved_at, NEW.approved_by) IS DISTINCT FROM (OLD.approved_at, OLD.approved_by)) THEN
		RAISE EXCEPTION 'charges are immutable; use adjustments'
			USING ERRCODE = 'check_violation', CONSTRAINT = 'charges_immutable';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER charges_guard
	BEFORE UPDATE ON "charges"
	FOR EACH ROW EXECUTE FUNCTION enforce_charge_update();
--> statement-breakpoint
CREATE TRIGGER charges_no_delete
	BEFORE DELETE ON "charges"
	FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
--> statement-breakpoint
-- Money against a charge: never more than the amount due, refunds never more than received,
-- nothing before a review-flagged charge is approved; adjustments never below what was paid.
CREATE OR REPLACE FUNCTION charge_balance(p_charge_id uuid, OUT due bigint, OUT paid bigint)
LANGUAGE sql STABLE AS $$
	SELECT c.amount_dirham + coalesce((SELECT sum(delta_dirham) FROM charge_adjustments WHERE charge_id = c.id), 0),
	       coalesce((SELECT sum(CASE WHEN kind = 'payment' THEN amount_dirham ELSE -amount_dirham END)
	                 FROM payments WHERE charge_id = c.id), 0)
	FROM charges c WHERE c.id = p_charge_id;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION enforce_charge_payment() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
	b record;
	pending_review boolean;
BEGIN
	IF NEW.charge_id IS NULL THEN
		RETURN NEW;
	END IF;
	SELECT requires_review AND approved_at IS NULL INTO pending_review FROM charges WHERE id = NEW.charge_id FOR UPDATE;
	SELECT * INTO b FROM charge_balance(NEW.charge_id);
	IF NEW.kind = 'payment' AND pending_review THEN
		RAISE EXCEPTION 'charge awaits review'
			USING ERRCODE = 'check_violation', CONSTRAINT = 'payments_charge_review';
	END IF;
	IF (NEW.kind = 'payment' AND b.paid + NEW.amount_dirham > b.due)
		OR (NEW.kind = 'refund' AND NEW.amount_dirham > b.paid) THEN
		RAISE EXCEPTION 'payment outside the charge balance'
			USING ERRCODE = 'check_violation', CONSTRAINT = 'payments_charge_bound';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER payments_charge_guard
	BEFORE INSERT ON "payments"
	FOR EACH ROW EXECUTE FUNCTION enforce_charge_payment();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION enforce_charge_adjustment() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
	b record;
BEGIN
	PERFORM 1 FROM charges WHERE id = NEW.charge_id FOR UPDATE;
	SELECT * INTO b FROM charge_balance(NEW.charge_id);
	IF b.due + NEW.delta_dirham < b.paid THEN
		RAISE EXCEPTION 'adjustment would leave less due than already paid (refund first)'
			USING ERRCODE = 'check_violation', CONSTRAINT = 'charge_adjustments_bound';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER charge_adjustments_bound_guard
	BEFORE INSERT ON "charge_adjustments"
	FOR EACH ROW EXECUTE FUNCTION enforce_charge_adjustment();
--> statement-breakpoint
-- Offline operations: only a review decision may be recorded, once.
CREATE OR REPLACE FUNCTION enforce_offline_operation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
	IF OLD.status <> 'review' OR NEW.status = 'review'
		OR (NEW.id, NEW.device_id, NEW.staff_id, NEW.kind, NEW.user_id, NEW.guest_id, NEW.occurred_at, NEW.received_at)
			IS DISTINCT FROM (OLD.id, OLD.device_id, OLD.staff_id, OLD.kind, OLD.user_id, OLD.guest_id, OLD.occurred_at, OLD.received_at)
		OR NEW.resolved_by IS NULL OR NEW.resolution IS NULL THEN
		RAISE EXCEPTION 'offline operations are immutable except one review decision'
			USING ERRCODE = 'check_violation', CONSTRAINT = 'offline_operations_immutable';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER offline_operations_guard
	BEFORE UPDATE ON "offline_operations"
	FOR EACH ROW EXECUTE FUNCTION enforce_offline_operation();
--> statement-breakpoint
CREATE TRIGGER offline_operations_no_delete
	BEFORE DELETE ON "offline_operations"
	FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
