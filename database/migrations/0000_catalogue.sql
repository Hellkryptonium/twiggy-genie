CREATE TYPE "public"."allergen" AS ENUM('dairy', 'egg', 'gluten', 'peanut', 'shellfish', 'soy', 'tree_nut');--> statement-breakpoint
CREATE TYPE "public"."veg_type" AS ENUM('veg', 'egg', 'nonveg');--> statement-breakpoint
CREATE TABLE "dishes" (
	"id" text PRIMARY KEY NOT NULL,
	"restaurant_id" text NOT NULL,
	"name" text NOT NULL,
	"veg_type" "veg_type" NOT NULL,
	"jain_friendly" boolean NOT NULL,
	"spice_level" integer NOT NULL,
	"allergens" "allergen"[] NOT NULL,
	"price" integer NOT NULL,
	"prep_minutes" integer NOT NULL,
	"rating" double precision NOT NULL,
	CONSTRAINT "dish_rating" CHECK ("dishes"."rating" BETWEEN 0 AND 5),
	CONSTRAINT "spice_range" CHECK ("dishes"."spice_level" BETWEEN 0 AND 5),
	CONSTRAINT "positive_price" CHECK ("dishes"."price" > 0),
	CONSTRAINT "positive_prep" CHECK ("dishes"."prep_minutes" > 0),
	CONSTRAINT "jain_is_veg" CHECK (NOT "dishes"."jain_friendly" OR "dishes"."veg_type" = 'veg')
);
--> statement-breakpoint
CREATE TABLE "restaurants" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"city" text NOT NULL,
	"cuisine" text NOT NULL,
	"description" text NOT NULL,
	"lat" double precision NOT NULL,
	"lng" double precision NOT NULL,
	"rating" double precision NOT NULL,
	"open_hours" text NOT NULL,
	"is_open" boolean NOT NULL,
	"price_band" integer NOT NULL,
	CONSTRAINT "restaurant_rating" CHECK ("restaurants"."rating" BETWEEN 0 AND 5),
	CONSTRAINT "price_band_range" CHECK ("restaurants"."price_band" BETWEEN 1 AND 4)
);
--> statement-breakpoint
ALTER TABLE "dishes" ADD CONSTRAINT "dishes_restaurant_id_restaurants_id_fk" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "dishes_restaurant_idx" ON "dishes" USING btree ("restaurant_id");