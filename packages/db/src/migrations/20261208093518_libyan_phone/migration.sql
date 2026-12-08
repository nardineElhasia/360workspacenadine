-- NOT VALID: every insert/update is checked; rows created before this rule are left as they are
-- (no data rewritten). Run VALIDATE CONSTRAINT once they are corrected.
ALTER TABLE "user" ADD CONSTRAINT "user_phone_libyan_mobile_check" CHECK ("phone" ~ '^\+2189[1-5][0-9]{7}$') NOT VALID;--> statement-breakpoint
ALTER TABLE "guests" ADD CONSTRAINT "guests_phone_libyan_mobile_check" CHECK ("phone" is null or "phone" ~ '^\+2189[1-5][0-9]{7}$') NOT VALID;