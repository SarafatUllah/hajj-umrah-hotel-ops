-- Rebuilding booking_price_line_unique holds an ACCESS EXCLUSIVE lock on booking_price_line until the migration commits.
-- Wait at most 5s for that lock: behind a long transaction the migration fails (retry it) instead of queuing every
-- booking write behind itself. Reset at the end, so later migrations in the same run keep the default.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
ALTER TABLE "booking_price_line" DROP CONSTRAINT "booking_price_line_unique";--> statement-breakpoint
ALTER TABLE "room" ADD COLUMN "price_adjustment_halalas" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "booking_price_line" ADD COLUMN "price_adjustment_halalas" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "booking_price_line" ADD CONSTRAINT "booking_price_line_unique" UNIQUE NULLS NOT DISTINCT("organization_id","booking_id","night","kind","room_type_id","price_adjustment_halalas");--> statement-breakpoint
ALTER TABLE "room" ADD CONSTRAINT "room_price_adjustment_check" CHECK ("room"."price_adjustment_halalas" between -1000000 and 1000000);--> statement-breakpoint
RESET lock_timeout;
