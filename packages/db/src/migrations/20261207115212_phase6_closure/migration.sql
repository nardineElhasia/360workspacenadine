ALTER TYPE "notification_type" ADD VALUE 'visit_open_after_close';--> statement-breakpoint
CREATE TABLE "debt_exemptions" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone,
	"granted_by" text NOT NULL,
	"reason" text NOT NULL,
	"user_id" text PRIMARY KEY,
	CONSTRAINT "debt_exemptions_reason_check" CHECK (length(trim("reason")) >= 3)
);
--> statement-breakpoint
CREATE TABLE "guest_rates" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"kind" "charge_kind" NOT NULL,
	"price_dirham" integer NOT NULL,
	"retired_at" timestamp with time zone,
	"space_id" uuid,
	"space_type_id" uuid,
	"unit_minutes" integer,
	CONSTRAINT "guest_rates_kind_check" CHECK ("kind" in ('day_pass', 'room_fee') and ("kind" = 'room_fee') = ("unit_minutes" is not null)),
	CONSTRAINT "guest_rates_values_check" CHECK ("price_dirham" >= 0 and ("unit_minutes" is null or "unit_minutes" between 1 and 1440)),
	CONSTRAINT "guest_rates_scope_check" CHECK ("space_id" is null or "space_type_id" is null)
);
--> statement-breakpoint
CREATE TABLE "staff_discount_limits" (
	"max_percent" integer NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" text NOT NULL,
	"user_id" text PRIMARY KEY,
	CONSTRAINT "staff_discount_limits_percent_check" CHECK ("max_percent" between 0 and 100)
);
--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "review_flagged_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "charges" ADD COLUMN "guest_rate_id" uuid;--> statement-breakpoint
ALTER TABLE "overtime_policies" ADD COLUMN "auto_charge_cap_minutes" integer;--> statement-breakpoint
CREATE UNIQUE INDEX "guest_rates_active_idx" ON "guest_rates" ("kind",coalesce("space_id", "space_type_id", '00000000-0000-0000-0000-000000000000'::uuid)) WHERE "retired_at" is null;--> statement-breakpoint
ALTER TABLE "charges" ADD CONSTRAINT "charges_guest_rate_id_guest_rates_id_fkey" FOREIGN KEY ("guest_rate_id") REFERENCES "guest_rates"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "debt_exemptions" ADD CONSTRAINT "debt_exemptions_granted_by_user_id_fkey" FOREIGN KEY ("granted_by") REFERENCES "user"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "debt_exemptions" ADD CONSTRAINT "debt_exemptions_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "guest_rates" ADD CONSTRAINT "guest_rates_created_by_user_id_fkey" FOREIGN KEY ("created_by") REFERENCES "user"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "guest_rates" ADD CONSTRAINT "guest_rates_space_id_spaces_id_fkey" FOREIGN KEY ("space_id") REFERENCES "spaces"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "guest_rates" ADD CONSTRAINT "guest_rates_space_type_id_space_types_id_fkey" FOREIGN KEY ("space_type_id") REFERENCES "space_types"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "staff_discount_limits" ADD CONSTRAINT "staff_discount_limits_updated_by_user_id_fkey" FOREIGN KEY ("updated_by") REFERENCES "user"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "staff_discount_limits" ADD CONSTRAINT "staff_discount_limits_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "guests" ADD CONSTRAINT "guests_anonymized_check" CHECK ("anonymized_at" is null or ("phone" is null and "email" is null and "notes" is null and "full_name" = 'Anonymized guest'));--> statement-breakpoint
ALTER TABLE "overtime_policies" ADD CONSTRAINT "overtime_policies_cap_required" CHECK (num_nonnulls("auto_charge_cap_dirham", "auto_charge_cap_minutes") >= 1);--> statement-breakpoint
ALTER TABLE "overtime_policies" DROP CONSTRAINT "overtime_policies_unit_check", ADD CONSTRAINT "overtime_policies_unit_check" CHECK ("unit_minutes" between 1 and 240);--> statement-breakpoint
ALTER TABLE "overtime_policies" DROP CONSTRAINT "overtime_policies_cap_check", ADD CONSTRAINT "overtime_policies_cap_check" CHECK (("auto_charge_cap_dirham" is null or "auto_charge_cap_dirham" > 0) and ("auto_charge_cap_minutes" is null or "auto_charge_cap_minutes" > 0));--> statement-breakpoint
-- Guest tariffs: a price never changes in place; retiring is recorded once; no delete.
CREATE OR REPLACE FUNCTION enforce_guest_rate_update() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
	IF (NEW.kind, NEW.price_dirham, NEW.unit_minutes, NEW.space_id, NEW.space_type_id, NEW.created_at, NEW.created_by)
		IS DISTINCT FROM (OLD.kind, OLD.price_dirham, OLD.unit_minutes, OLD.space_id, OLD.space_type_id, OLD.created_at, OLD.created_by)
		OR (OLD.retired_at IS NOT NULL AND NEW.retired_at IS DISTINCT FROM OLD.retired_at) THEN
		RAISE EXCEPTION 'guest tariffs are history: add a new tariff instead'
			USING ERRCODE = 'check_violation', CONSTRAINT = 'guest_rates_immutable';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER guest_rates_guard
	BEFORE UPDATE ON "guest_rates"
	FOR EACH ROW EXECUTE FUNCTION enforce_guest_rate_update();
--> statement-breakpoint
CREATE TRIGGER guest_rates_no_delete
	BEFORE DELETE ON "guest_rates"
	FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
--> statement-breakpoint
-- Charges: the applied guest tariff is part of the immutable record.
CREATE OR REPLACE FUNCTION enforce_charge_update() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
	IF (NEW.amount_dirham, NEW.kind, NEW.user_id, NEW.guest_id, NEW.booking_id, NEW.overtime_session_id, NEW.requires_review, NEW.guest_rate_id)
		IS DISTINCT FROM (OLD.amount_dirham, OLD.kind, OLD.user_id, OLD.guest_id, OLD.booking_id, OLD.overtime_session_id, OLD.requires_review, OLD.guest_rate_id)
		OR (OLD.approved_at IS NOT NULL AND (NEW.approved_at, NEW.approved_by) IS DISTINCT FROM (OLD.approved_at, OLD.approved_by)) THEN
		RAISE EXCEPTION 'charges are immutable; use adjustments'
			USING ERRCODE = 'check_violation', CONSTRAINT = 'charges_immutable';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
-- Discount ceilings apply to receptionists only.
CREATE OR REPLACE FUNCTION enforce_staff_discount_limit() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM "user" WHERE id = NEW.user_id AND role = 'receptionist') THEN
		RAISE EXCEPTION 'discount limits apply to receptionists only'
			USING ERRCODE = 'check_violation', CONSTRAINT = 'staff_discount_limits_grantee';
	END IF;
	IF NOT EXISTS (SELECT 1 FROM "user" WHERE id = NEW.updated_by AND role = 'admin') THEN
		RAISE EXCEPTION 'only administrators set discount limits'
			USING ERRCODE = 'check_violation', CONSTRAINT = 'staff_permissions_grantor';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER staff_discount_limits_guard
	BEFORE INSERT OR UPDATE ON "staff_discount_limits"
	FOR EACH ROW EXECUTE FUNCTION enforce_staff_discount_limit();
--> statement-breakpoint
-- Closing-time review flag is set once; it never closes the visit.
CREATE OR REPLACE FUNCTION enforce_visit_review_flag() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
	IF OLD.review_flagged_at IS NOT NULL AND NEW.review_flagged_at IS DISTINCT FROM OLD.review_flagged_at THEN
		RAISE EXCEPTION 'the closing-time review flag is set once'
			USING ERRCODE = 'check_violation', CONSTRAINT = 'visits_immutable';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER visits_review_flag_guard
	BEFORE UPDATE OF review_flagged_at ON "visits"
	FOR EACH ROW EXECUTE FUNCTION enforce_visit_review_flag();
--> statement-breakpoint
-- Guest anonymization is real and irreversible: personal fields are cleared and stay cleared.
--> statement-breakpoint
CREATE OR REPLACE FUNCTION enforce_guest_anonymized() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
	IF OLD.anonymized_at IS NOT NULL AND (NEW.anonymized_at IS DISTINCT FROM OLD.anonymized_at
		OR (NEW.full_name, NEW.phone, NEW.email, NEW.notes) IS DISTINCT FROM (OLD.full_name, OLD.phone, OLD.email, OLD.notes)) THEN
		RAISE EXCEPTION 'an anonymized guest cannot be re-identified'
			USING ERRCODE = 'check_violation', CONSTRAINT = 'guests_anonymized_immutable';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER guests_anonymized_guard
	BEFORE UPDATE ON "guests"
	FOR EACH ROW EXECUTE FUNCTION enforce_guest_anonymized();
