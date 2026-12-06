-- Let bookings_period_check report invalid periods instead of failing inside tstzrange().
CREATE OR REPLACE FUNCTION enforce_booking_capacity() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
	space_capacity integer;
	taken integer;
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
