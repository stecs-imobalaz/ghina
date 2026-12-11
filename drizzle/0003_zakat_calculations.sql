CREATE TABLE "market_prices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"base_currency" char(3) NOT NULL,
	"gold_price_per_gram_minor" bigint NOT NULL,
	"silver_price_per_gram_minor" bigint NOT NULL,
	"fx_rates" jsonb NOT NULL,
	"as_of" timestamp with time zone NOT NULL,
	"source" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "zakat_calculations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"as_of" date NOT NULL,
	"status" text NOT NULL,
	"base_currency" char(3) NOT NULL,
	"total_due_minor" bigint NOT NULL,
	"rule_set_version" text NOT NULL,
	"snapshot" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "hawl_start_date" date;--> statement-breakpoint
ALTER TABLE "zakat_calculations" ADD CONSTRAINT "zakat_calculations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "market_prices_currency_as_of_idx" ON "market_prices" USING btree ("base_currency","as_of");--> statement-breakpoint
CREATE INDEX "zakat_calculations_user_created_idx" ON "zakat_calculations" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE FUNCTION zakat_calculations_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'zakat_calculations rows cannot be changed; save a new calculation instead';
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER zakat_calculations_no_update BEFORE UPDATE ON "zakat_calculations"
  FOR EACH ROW EXECUTE FUNCTION zakat_calculations_immutable();
