DO $$ BEGIN
 CREATE TYPE "public"."coupon_discount_type" AS ENUM('PERCENT', 'FIXED');
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 CREATE TYPE "public"."coupon_scope" AS ENUM('RESTAURANT', 'BRANCH', 'CATEGORY', 'ITEM');
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "coupons" (
	"id" text PRIMARY KEY NOT NULL,
	"restaurant_id" text NOT NULL,
	"code" text NOT NULL,
	"description" text,
	"discount_type" "coupon_discount_type" NOT NULL,
	"discount_value" integer NOT NULL,
	"max_discount_cents" integer,
	"min_order_amount_cents" integer,
	"scope" "coupon_scope" DEFAULT 'RESTAURANT' NOT NULL,
	"scope_id" text,
	"usage_limit" integer,
	"starts_at" timestamp with time zone,
	"ends_at" timestamp with time zone,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "coupons" ADD CONSTRAINT "coupons_restaurant_id_restaurants_id_fk" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "coupons_restaurant_id_idx" ON "coupons" USING btree ("restaurant_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "coupons_restaurant_id_code_unique" ON "coupons" USING btree ("restaurant_id","code");
