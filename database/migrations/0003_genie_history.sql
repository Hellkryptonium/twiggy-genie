CREATE TABLE "genie_turns" (
	"id" serial PRIMARY KEY NOT NULL,
	"profile_id" uuid NOT NULL,
	"message" text NOT NULL,
	"reply" text NOT NULL,
	"status" text NOT NULL,
	"context" jsonb NOT NULL,
	"order_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "confirmations" ADD COLUMN "genie_session_id" text;--> statement-breakpoint
ALTER TABLE "confirmations" ADD COLUMN "genie_reply_id" uuid;--> statement-breakpoint
ALTER TABLE "genie_turns" ADD CONSTRAINT "genie_turns_profile_id_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "genie_turns_profile_idx" ON "genie_turns" USING btree ("profile_id","id");--> statement-breakpoint
ALTER TABLE "confirmations" ADD CONSTRAINT "confirmations_genie_session_id_sessions_id_fk" FOREIGN KEY ("genie_session_id") REFERENCES "public"."sessions"("id") ON DELETE set null ON UPDATE no action;