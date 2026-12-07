ALTER TYPE "financial_permission" RENAME TO "staff_permission";--> statement-breakpoint
ALTER TYPE "notification_type" ADD VALUE 'overtime_started';--> statement-breakpoint
ALTER TYPE "notification_type" ADD VALUE 'overtime_vacate';--> statement-breakpoint
ALTER TYPE "notification_type" ADD VALUE 'overtime_ended';--> statement-breakpoint
ALTER TYPE "notification_type" ADD VALUE 'payment_received';--> statement-breakpoint
ALTER TYPE "staff_permission" ADD VALUE 'attendance.correct_entry';--> statement-breakpoint
ALTER TYPE "staff_permission" ADD VALUE 'attendance.correct_exit';--> statement-breakpoint
ALTER TYPE "staff_permission" ADD VALUE 'attendance.review';--> statement-breakpoint
ALTER TYPE "staff_permission" ADD VALUE 'charge.adjust';--> statement-breakpoint
ALTER TYPE "staff_permission" ADD VALUE 'charge.waive';--> statement-breakpoint
ALTER TYPE "staff_permission" ADD VALUE 'charge.discount';--> statement-breakpoint
ALTER TYPE "staff_permission" ADD VALUE 'charge.approve';