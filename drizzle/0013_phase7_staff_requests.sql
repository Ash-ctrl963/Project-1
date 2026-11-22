DO $$ BEGIN
 CREATE TYPE "public"."staff_request_status" AS ENUM('PENDING', 'ACKNOWLEDGED', 'RESOLVED');
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 CREATE TYPE "public"."staff_request_type" AS ENUM('CALL_STAFF', 'REQUEST_BILL', 'WATER', 'ASSISTANCE');
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "staff_requests" (
	"id" text PRIMARY KEY NOT NULL,
	"restaurant_id" text NOT NULL,
	"branch_id" text NOT NULL,
	"table_id" text NOT NULL,
	"order_id" text,
	"type" "staff_request_type" NOT NULL,
	"status" "staff_request_status" DEFAULT 'PENDING' NOT NULL,
	"note" text,
	"acknowledged_at" timestamp with time zone,
	"resolved_at" timestamp with time zone,
	"handled_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "staff_requests" ADD CONSTRAINT "staff_requests_restaurant_id_restaurants_id_fk" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "staff_requests" ADD CONSTRAINT "staff_requests_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "staff_requests" ADD CONSTRAINT "staff_requests_table_id_tables_id_fk" FOREIGN KEY ("table_id") REFERENCES "public"."tables"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "staff_requests" ADD CONSTRAINT "staff_requests_handled_by_user_id_users_id_fk" FOREIGN KEY ("handled_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "staff_requests_restaurant_id_status_idx" ON "staff_requests" USING btree ("restaurant_id","status");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "staff_requests_table_id_idx" ON "staff_requests" USING btree ("table_id");