CREATE TYPE "financial_permission" AS ENUM('payment.read', 'payment.record', 'payment.installment', 'payment.refund', 'report.finance');--> statement-breakpoint
CREATE TABLE "staff_permissions" (
	"granted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"granted_by" text NOT NULL,
	"permission" "financial_permission",
	"user_id" text,
	CONSTRAINT "staff_permissions_pkey" PRIMARY KEY("user_id","permission")
);
--> statement-breakpoint
ALTER TABLE "staff_permissions" ADD CONSTRAINT "staff_permissions_granted_by_user_id_fkey" FOREIGN KEY ("granted_by") REFERENCES "user"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "staff_permissions" ADD CONSTRAINT "staff_permissions_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE;--> statement-breakpoint
-- Privilege guard: only receptionists hold grants and only admins grant them.
CREATE OR REPLACE FUNCTION enforce_staff_permission() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM "user" WHERE id = NEW.user_id AND role = 'receptionist') THEN
		RAISE EXCEPTION 'financial permissions can only be granted to receptionists'
			USING ERRCODE = 'check_violation', CONSTRAINT = 'staff_permissions_grantee';
	END IF;
	IF NOT EXISTS (SELECT 1 FROM "user" WHERE id = NEW.granted_by AND role = 'admin') THEN
		RAISE EXCEPTION 'only administrators can grant financial permissions'
			USING ERRCODE = 'check_violation', CONSTRAINT = 'staff_permissions_grantor';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER staff_permissions_guard
	BEFORE INSERT OR UPDATE ON "staff_permissions"
	FOR EACH ROW EXECUTE FUNCTION enforce_staff_permission();
--> statement-breakpoint
-- A role change away from receptionist drops every financial grant.
CREATE OR REPLACE FUNCTION drop_staff_permissions_on_role_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
	IF OLD.role = 'receptionist' AND NEW.role IS DISTINCT FROM 'receptionist' THEN
		DELETE FROM staff_permissions WHERE user_id = NEW.id;
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER user_role_change_drops_staff_permissions
	AFTER UPDATE OF role ON "user"
	FOR EACH ROW EXECUTE FUNCTION drop_staff_permissions_on_role_change();
