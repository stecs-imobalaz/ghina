ALTER TABLE "users" ADD COLUMN "stecs_customer_id" text NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "email" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "name" text;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_stecs_customer_id_unique" UNIQUE("stecs_customer_id");