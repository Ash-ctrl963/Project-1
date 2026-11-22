DO $$ BEGIN
 CREATE TYPE "public"."table_status" AS ENUM('AVAILABLE', 'OCCUPIED', 'ORDERING', 'ORDERED', 'PREPARING', 'READY', 'BILL_REQUESTED', 'COMPLETED');
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "table_tokens" (
	"id" text PRIMARY KEY NOT NULL,
	"restaurant_id" text NOT NULL,
	"table_id" text NOT NULL,
	"token" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tables" (
	"id" text PRIMARY KEY NOT NULL,
	"restaurant_id" text NOT NULL,
	"branch_id" text NOT NULL,
	"name" text NOT NULL,
	"capacity" integer,
	"section" text,
	"status" "table_status" DEFAULT 'AVAILABLE' NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "table_tokens" ADD CONSTRAINT "table_tokens_restaurant_id_restaurants_id_fk" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "table_tokens" ADD CONSTRAINT "table_tokens_table_id_tables_id_fk" FOREIGN KEY ("table_id") REFERENCES "public"."tables"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "tables" ADD CONSTRAINT "tables_restaurant_id_restaurants_id_fk" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "tables" ADD CONSTRAINT "tables_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "table_tokens_token_unique" ON "table_tokens" USING btree ("token");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "table_tokens_table_id_idx" ON "table_tokens" USING btree ("table_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "table_tokens_restaurant_id_idx" ON "table_tokens" USING btree ("restaurant_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tables_restaurant_id_idx" ON "tables" USING btree ("restaurant_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tables_branch_id_idx" ON "tables" USING btree ("branch_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "tables_branch_id_name_unique" ON "tables" USING btree ("branch_id","name");