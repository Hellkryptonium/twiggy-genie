CREATE TABLE "shared_order_items" (
	"shared_order_id" uuid NOT NULL,
	"profile_id" uuid NOT NULL,
	"dish_id" text NOT NULL,
	"quantity" integer NOT NULL,
	CONSTRAINT "shared_order_items_shared_order_id_profile_id_dish_id_pk" PRIMARY KEY("shared_order_id","profile_id","dish_id"),
	CONSTRAINT "shared_quantity" CHECK ("shared_order_items"."quantity" BETWEEN 1 AND 99)
);
--> statement-breakpoint
CREATE TABLE "shared_order_members" (
	"shared_order_id" uuid NOT NULL,
	"profile_id" uuid NOT NULL,
	CONSTRAINT "shared_order_members_shared_order_id_profile_id_pk" PRIMARY KEY("shared_order_id","profile_id")
);
--> statement-breakpoint
CREATE TABLE "shared_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"restaurant_id" text NOT NULL,
	"budget" integer NOT NULL,
	"invite_hash" text NOT NULL,
	"invite_expires_at" timestamp with time zone NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "shared_orders_invite_hash_unique" UNIQUE("invite_hash"),
	CONSTRAINT "shared_budget" CHECK ("shared_orders"."budget" > 0)
);
--> statement-breakpoint
ALTER TABLE "confirmations" ADD COLUMN "shared_order_id" uuid;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "shared_order_id" uuid;--> statement-breakpoint
ALTER TABLE "shared_order_items" ADD CONSTRAINT "shared_order_items_dish_id_dishes_id_fk" FOREIGN KEY ("dish_id") REFERENCES "public"."dishes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shared_order_items" ADD CONSTRAINT "shared_item_member_fk" FOREIGN KEY ("shared_order_id","profile_id") REFERENCES "public"."shared_order_members"("shared_order_id","profile_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shared_order_members" ADD CONSTRAINT "shared_order_members_shared_order_id_shared_orders_id_fk" FOREIGN KEY ("shared_order_id") REFERENCES "public"."shared_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shared_order_members" ADD CONSTRAINT "shared_order_members_profile_id_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shared_orders" ADD CONSTRAINT "shared_orders_owner_id_profiles_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shared_orders" ADD CONSTRAINT "shared_orders_restaurant_id_restaurants_id_fk" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "confirmations" ADD CONSTRAINT "confirmations_shared_order_id_shared_orders_id_fk" FOREIGN KEY ("shared_order_id") REFERENCES "public"."shared_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_shared_order_id_shared_orders_id_fk" FOREIGN KEY ("shared_order_id") REFERENCES "public"."shared_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_shared_order_id_unique" UNIQUE("shared_order_id");