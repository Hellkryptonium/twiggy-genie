import { z } from 'zod';
import { vegType } from '@twiggy/database';
import { allergenName, cityName, dietName } from '../identity/profile.js';

const query = z.string().trim().min(1).max(120);
const spice = z.int().min(0).max(5);
const rating = z.number().min(0).max(5);
const filters = {
  query: query
    .optional()
    .describe('Literal substring in restaurant name, dish name or cuisine'),
  diet: dietName
    .optional()
    .describe('Additional diet restriction. Cannot override the saved diet.'),
  allergens: z
    .array(z.string().min(1).max(40))
    .max(32)
    .optional()
    .describe('Additional allergens to exclude'),
  veg_only: z.boolean().optional(),
  nonveg_only: z
    .boolean()
    .optional()
    .describe(
      'Only dishes tagged nonveg. Excludes veg and egg. Cannot expand the profile diet.',
    ),
  min_price: z.int().nonnegative().optional(),
  max_price: z
    .int()
    .positive()
    .optional()
    .describe('Maximum rupees for a dish, capped at the saved budget'),
  min_rating: rating.optional().describe('Minimum restaurant rating'),
  min_spice: spice.optional(),
  max_spice: spice.optional(),
  max_eta_minutes: z.int().positive().optional(),
};

export const searchInput = z.strictObject({
  ...filters,
  quantity: z
    .int()
    .min(1)
    .max(99)
    .optional()
    .describe('Portions of one dish, default 1'),
  max_total: z
    .int()
    .positive()
    .optional()
    .describe(
      'Maximum INR for all requested portions together, capped at the saved budget',
    ),
  city: query.optional().describe('Optional city within the delivery profile'),
  cuisine: query.optional(),
  limit: z
    .int()
    .min(1)
    .max(20)
    .optional()
    .describe('Maximum restaurants, default 10'),
});
export const menuInput = z.strictObject({
  restaurant_id: z.string().regex(/^R\d{3}$/),
  ...filters,
});
export type Search = z.infer<typeof searchInput>;
export type Menu = z.infer<typeof menuInput>;

const dishResult = z.object({
  id: z.string(),
  name: z.string(),
  veg_type: z.enum(vegType.enumValues),
  jain_friendly: z.boolean(),
  spice_level: spice,
  allergens: z.array(allergenName),
  price: z.int(),
  prep_minutes: z.int(),
  rating,
  eta_minutes: z.int(),
});
const restaurantResult = z.object({
  id: z.string(),
  name: z.string(),
  city: cityName,
  cuisine: z.string(),
  rating,
  is_open: z.literal(true),
  travel_minutes: z.int(),
  dishes: z.array(dishResult),
});
export const searchOutput = z.object({
  restaurants: z.array(restaurantResult),
  budget_warning: z
    .object({
      code: z.literal('BUDGET_EXCEEDED'),
      budget: z.int(),
      quantity: z.int(),
      max_unit_price: z.int(),
      second_confirmation_above: z.int(),
      message: z.string(),
    })
    .optional(),
});
export const menuOutput = z.object({ restaurant: restaurantResult });
export type BudgetWarning = NonNullable<
  z.infer<typeof searchOutput>['budget_warning']
>;
export type RestaurantResult = z.infer<typeof restaurantResult>;

// Only the HTTP query string requires scalar coercion. MCP inputs remain typed.
export function queryFields(params: Record<string, unknown>) {
  const fields = { ...params };
  for (const key of [
    'min_price',
    'max_price',
    'quantity',
    'max_total',
    'min_rating',
    'min_spice',
    'max_spice',
    'max_eta_minutes',
    'limit',
  ]) {
    const value = fields[key];
    if (typeof value === 'string' && /^\d+(\.\d+)?$/.test(value))
      fields[key] = Number(value);
  }
  if (fields.veg_only === 'true' || fields.veg_only === 'false')
    fields.veg_only = fields.veg_only === 'true';
  if (typeof fields.allergens === 'string')
    fields.allergens = fields.allergens.split(',');
  return fields;
}
