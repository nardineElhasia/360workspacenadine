-- Per-person overlap is scoped to the space type (business decision 2026-12-06):
-- a person may hold a desk and a meeting room at the same time, but not two desks
-- or two rooms. bookings.space_type_id is a trigger-maintained copy of the space's
-- type, kept consistent by a composite FK.
ALTER TABLE "bookings" DROP CONSTRAINT "bookings_space_id_spaces_id_fkey";--> statement-breakpoint
ALTER TABLE "spaces" ADD CONSTRAINT "spaces_id_type_unique" UNIQUE("id","space_type_id");--> statement-breakpoint
-- Safe for existing rows: add nullable, backfill, then enforce NOT NULL.
ALTER TABLE "bookings" ADD COLUMN "space_type_id" uuid;--> statement-breakpoint
UPDATE "bookings" b SET "space_type_id" = s."space_type_id" FROM "spaces" s WHERE s."id" = b."space_id";--> statement-breakpoint
ALTER TABLE "bookings" ALTER COLUMN "space_type_id" SET NOT NULL;--> statement-breakpoint
CREATE INDEX "bookings_user_type_starts_idx" ON "bookings" ("user_id","space_type_id","starts_at");--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_space_type_fkey" FOREIGN KEY ("space_id","space_type_id") REFERENCES "spaces"("id","space_type_id") ON DELETE RESTRICT ON UPDATE CASCADE;--> statement-breakpoint
CREATE OR REPLACE FUNCTION fill_booking_space_type() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
	-- NOT NULL is checked after BEFORE triggers, so callers may leave the column empty.
	SELECT space_type_id INTO NEW.space_type_id FROM spaces WHERE id = NEW.space_id;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER bookings_space_type_fill
	BEFORE INSERT OR UPDATE OF space_id ON "bookings"
	FOR EACH ROW EXECUTE FUNCTION fill_booking_space_type();
--> statement-breakpoint
ALTER TABLE "bookings" DROP CONSTRAINT "bookings_no_user_overlap";--> statement-breakpoint
ALTER TABLE "bookings"
	ADD CONSTRAINT "bookings_no_user_overlap"
	EXCLUDE USING gist (
		"user_id" WITH =,
		"space_type_id" WITH =,
		tstzrange("starts_at", "ends_at", '[)') WITH &&
	) WHERE ("status" IN ('confirmed', 'checked_in'));
