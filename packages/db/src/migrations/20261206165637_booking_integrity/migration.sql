-- Booking integrity rules that the ORM cannot express.
-- 1) One person cannot hold two active bookings whose periods overlap.
-- 2) Active bookings on a space never exceed its capacity. The trigger locks the
--    space row (FOR UPDATE), so concurrent inserts for the same space serialize
--    and the second one counts the first after it commits.
--    The overlap count is conservative for slot bookings with capacity > 1.

CREATE EXTENSION IF NOT EXISTS btree_gist;
--> statement-breakpoint
ALTER TABLE "bookings"
	ADD CONSTRAINT "bookings_no_user_overlap"
	EXCLUDE USING gist (
		"user_id" WITH =,
		tstzrange("starts_at", "ends_at", '[)') WITH &&
	) WHERE ("status" IN ('confirmed', 'checked_in'));
--> statement-breakpoint
CREATE OR REPLACE FUNCTION enforce_booking_capacity() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
	space_capacity integer;
	taken integer;
BEGIN
	IF NEW.status NOT IN ('confirmed', 'checked_in') THEN
		RETURN NEW;
	END IF;

	IF TG_OP = 'UPDATE'
		AND OLD.status IN ('confirmed', 'checked_in')
		AND NEW.space_id = OLD.space_id
		AND NEW.starts_at = OLD.starts_at
		AND NEW.ends_at = OLD.ends_at THEN
		RETURN NEW;
	END IF;

	SELECT capacity INTO space_capacity
	FROM spaces
	WHERE id = NEW.space_id AND is_active
	FOR UPDATE;

	IF space_capacity IS NULL THEN
		RAISE EXCEPTION 'space % is not bookable', NEW.space_id
			USING ERRCODE = 'check_violation', CONSTRAINT = 'bookings_space_active';
	END IF;

	SELECT count(*) INTO taken
	FROM bookings
	WHERE space_id = NEW.space_id
		AND id <> NEW.id
		AND status IN ('confirmed', 'checked_in')
		AND tstzrange(starts_at, ends_at, '[)') && tstzrange(NEW.starts_at, NEW.ends_at, '[)');

	IF taken >= space_capacity THEN
		RAISE EXCEPTION 'space % is full for the requested period', NEW.space_id
			USING ERRCODE = 'exclusion_violation', CONSTRAINT = 'bookings_capacity';
	END IF;

	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER bookings_capacity_guard
	BEFORE INSERT OR UPDATE OF status, space_id, starts_at, ends_at ON "bookings"
	FOR EACH ROW EXECUTE FUNCTION enforce_booking_capacity();
--> statement-breakpoint
-- Ledger and audit rows are append-only.
CREATE OR REPLACE FUNCTION forbid_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
	RAISE EXCEPTION '% is append-only', TG_TABLE_NAME
		USING ERRCODE = 'insufficient_privilege';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER credit_ledger_append_only
	BEFORE UPDATE OR DELETE ON "credit_ledger"
	FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER audit_logs_append_only
	BEFORE UPDATE OR DELETE ON "audit_logs"
	FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
--> statement-breakpoint
-- A credit balance can never go negative. Locks the subscription row so concurrent
-- usage entries for the same subscription serialize.
CREATE OR REPLACE FUNCTION enforce_credit_balance() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
	balance bigint;
BEGIN
	IF NEW.delta >= 0 THEN
		RETURN NEW;
	END IF;

	PERFORM 1 FROM subscriptions WHERE id = NEW.subscription_id FOR UPDATE;

	SELECT coalesce(sum(delta), 0) INTO balance
	FROM credit_ledger
	WHERE subscription_id = NEW.subscription_id AND credit_type = NEW.credit_type;

	IF balance + NEW.delta < 0 THEN
		RAISE EXCEPTION 'insufficient % credit', NEW.credit_type
			USING ERRCODE = 'check_violation', CONSTRAINT = 'credit_ledger_balance';
	END IF;

	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER credit_ledger_balance_guard
	BEFORE INSERT ON "credit_ledger"
	FOR EACH ROW EXECUTE FUNCTION enforce_credit_balance();
