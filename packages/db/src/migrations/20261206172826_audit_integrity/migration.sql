ALTER TABLE "visits" DROP CONSTRAINT "visits_booking_id_bookings_id_fkey";--> statement-breakpoint
ALTER TABLE "credit_ledger" DROP CONSTRAINT "credit_ledger_booking_id_bookings_id_fkey";--> statement-breakpoint
ALTER TABLE "bookings" DROP CONSTRAINT "bookings_subscription_id_subscriptions_id_fkey";--> statement-breakpoint
DROP INDEX "subscriptions_one_active_per_user_idx";--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "renewed_from_id" uuid;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_id_user_unique" UNIQUE("id","user_id");--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_renewed_from_id_key" UNIQUE("renewed_from_id");--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_id_user_unique" UNIQUE("id","user_id");--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_id_subscription_unique" UNIQUE("id","subscription_id");--> statement-breakpoint
CREATE INDEX "visits_user_checked_in_idx" ON "visits" ("user_id","checked_in_at");--> statement-breakpoint
CREATE UNIQUE INDEX "credit_ledger_booking_once_idx" ON "credit_ledger" ("booking_id","credit_type","reason") WHERE "booking_id" is not null and "reason" in ('usage', 'reversal');--> statement-breakpoint
ALTER TABLE "visits" ADD CONSTRAINT "visits_booking_user_fkey" FOREIGN KEY ("booking_id","user_id") REFERENCES "bookings"("id","user_id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "credit_ledger" ADD CONSTRAINT "credit_ledger_booking_subscription_fkey" FOREIGN KEY ("booking_id","subscription_id") REFERENCES "bookings"("id","subscription_id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_renewed_from_fkey" FOREIGN KEY ("renewed_from_id") REFERENCES "subscriptions"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_subscription_user_fkey" FOREIGN KEY ("subscription_id","user_id") REFERENCES "subscriptions"("id","user_id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "qr_tokens" ADD CONSTRAINT "qr_tokens_redeemed_check" CHECK ("redeemed_device_id" is null or "redeemed_at" is not null);--> statement-breakpoint
-- Live subscription periods of one person never overlap (replaces "one active per user",
-- so a renewal can be created/paid in advance for the period right after the current one).
ALTER TABLE "subscriptions"
	ADD CONSTRAINT "subscriptions_no_overlap"
	EXCLUDE USING gist (
		"user_id" WITH =,
		tstzrange("starts_at", "ends_at", '[)') WITH &&
	) WHERE ("status" IN ('pending_payment', 'active', 'suspended'));
--> statement-breakpoint
-- Capacity by peak concurrency instead of "any overlap": a booking fits if, at every
-- instant of its period, fewer than `capacity` other active bookings are running.
-- The peak of overlapping half-open intervals is reached at one of their start points.
CREATE OR REPLACE FUNCTION enforce_booking_capacity() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
	space_capacity integer;
	peak integer;
	requested tstzrange;
BEGIN
	-- Leave invalid periods to the bookings_period_check constraint.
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

	SELECT capacity INTO space_capacity
	FROM spaces
	WHERE id = NEW.space_id AND is_active
	FOR UPDATE;

	IF space_capacity IS NULL THEN
		RAISE EXCEPTION 'space % is not bookable', NEW.space_id
			USING ERRCODE = 'check_violation', CONSTRAINT = 'bookings_space_active';
	END IF;

	requested := tstzrange(NEW.starts_at, NEW.ends_at, '[)');

	WITH others AS (
		SELECT tstzrange(starts_at, ends_at, '[)') AS period
		FROM bookings
		WHERE space_id = NEW.space_id
			AND id <> NEW.id
			AND status IN ('confirmed', 'checked_in')
			AND tstzrange(starts_at, ends_at, '[)') && requested
	), points AS (
		SELECT NEW.starts_at AS at
		UNION
		SELECT lower(period) FROM others WHERE lower(period) > NEW.starts_at
	)
	SELECT coalesce(max((SELECT count(*) FROM others WHERE others.period @> points.at)), 0)
	INTO peak
	FROM points;

	IF peak >= space_capacity THEN
		RAISE EXCEPTION 'space % is full for the requested period', NEW.space_id
			USING ERRCODE = 'exclusion_violation', CONSTRAINT = 'bookings_capacity';
	END IF;

	RETURN NEW;
END;
$$;
