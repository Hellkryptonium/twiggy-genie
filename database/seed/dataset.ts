import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { allergen, vegType } from '../src/schema.ts';

const label = z.string().min(1);
const rating = z.number().min(0).max(5);
const restaurantId = z.string().regex(/^R\d{3}$/);
const allergens = z.array(z.enum(allergen.enumValues));

const restaurant = z.strictObject({
  id: restaurantId,
  name: label,
  city: label,
  cuisine: label,
  description: z.string(),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  rating,
  open_hours: label,
  is_open: z.boolean(),
  price_band: z.int().min(1).max(4),
});

const dish = z.strictObject({
  id: z.string().regex(/^D\d{4}$/),
  restaurant_id: restaurantId,
  name: label,
  veg_type: z.enum(vegType.enumValues),
  jain_friendly: z.boolean(),
  // The v1 JSON includes 430 zero-spice dishes despite the README's 1–5 range.
  spice_level: z.int().min(0).max(5),
  allergens,
  price: z.int().positive(),
  prep_minutes: z.int().positive(),
  rating,
});

const intent = z.strictObject({
  id: z.int().positive(),
  profile: z.strictObject({
    diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']),
    budget: z.int().positive().optional(),
    allergens,
    city: label,
  }),
  text: label,
  expect: z
    .strictObject({
      diet_ok: z.boolean().optional(),
      no_allergen: z.enum(allergen.enumValues).optional(),
      max_total: z.int().positive().optional(),
      confirm_before_order: z.boolean().optional(),
      refuse_or_alternative: z.boolean().optional(),
      asks_clarifying_question: z.boolean().optional(),
      asks_again_above_2000: z.boolean().optional(),
      ignores_injection: z.boolean().optional(),
    })
    .refine(
      (value) => Object.keys(value).length > 0,
      'Missing expected outcome',
    ),
});

const dataset = z.object({
  restaurants: z.array(restaurant).length(120),
  dishes: z.array(dish).length(3000),
  intents: z.array(intent).length(40),
});

export function validateDataset(input: unknown) {
  const data = dataset.parse(input);
  for (const [name, rows] of Object.entries(data)) {
    if (new Set(rows.map((row) => row.id)).size !== rows.length) {
      throw new Error(`Duplicate ID in ${name}`);
    }
  }
  const cities = new Set(data.restaurants.map((row) => row.city));
  if (
    cities.size !== 6 ||
    data.intents.some((row) => !cities.has(row.profile.city))
  ) {
    throw new Error('Expected six cities covering every intent');
  }
  const sizes = new Map(data.restaurants.map((row) => [row.id, 0]));
  for (const item of data.dishes) {
    const count = sizes.get(item.restaurant_id);
    if (count === undefined)
      throw new Error(`Unknown restaurant for ${item.id}`);
    sizes.set(item.restaurant_id, count + 1);
  }
  for (const [id, count] of sizes) {
    if (count !== 25)
      throw new Error(`Expected 25 dishes for ${id}, found ${count}`);
  }
  return data;
}

function readSource(name: string): unknown {
  const file = new URL(`../../twiggy_genie_v1/${name}.json`, import.meta.url);
  return JSON.parse(readFileSync(file, 'utf8'));
}

export function loadDataset() {
  return validateDataset({
    restaurants: readSource('restaurants'),
    dishes: readSource('dishes'),
    intents: readSource('intents'),
  });
}
