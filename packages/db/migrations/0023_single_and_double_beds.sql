ALTER TABLE "room_base_config" ADD COLUMN "double_beds" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "room_capacity_override" ADD COLUMN "double_beds" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "room_type" ADD COLUMN "default_double_beds" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "room_base_config" ADD CONSTRAINT "room_base_config_double_beds_check" CHECK ("room_base_config"."double_beds" between 0 and "room_base_config"."physical_beds");--> statement-breakpoint
ALTER TABLE "room_capacity_override" ADD CONSTRAINT "room_override_double_beds_check" CHECK ("room_capacity_override"."double_beds" between 0 and "room_capacity_override"."physical_beds");--> statement-breakpoint
ALTER TABLE "room_type" ADD CONSTRAINT "room_type_double_beds_check" CHECK ("room_type"."default_double_beds" between 0 and "room_type"."default_physical_beds");