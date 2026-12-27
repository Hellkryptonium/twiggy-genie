import { z } from 'zod';
import { permitsDiet } from '../catalogue/policy.js';
import { allergenName, dietName } from '../identity/profile.js';
import type { Cart } from './contracts.js';

// A search is read-only. Only a successful edit or preview can tighten this cart.
export const cartLimits = z.object({
  max_total: z
    .int()
    .positive()
    .optional()
    .describe('Maximum INR for the whole cart until emptied or placed'),
  max_eta_minutes: z.int().positive().optional(),
  diet: dietName.optional(),
  allergens: z
    .array(allergenName)
    .max(32)
    .optional()
    .describe('Extra allergens to exclude from the whole cart'),
  min_spice: z.int().min(0).max(5).optional(),
  max_spice: z.int().min(0).max(5).optional(),
});
export type CartLimits = z.infer<typeof cartLimits>;

export function tighten(saved: unknown, input: CartLimits) {
  const current = cartLimits.parse(saved ?? {});
  const diets = ['nonveg', 'eggetarian', 'veg', 'jain'];
  if (
    input.diet &&
    diets.indexOf(input.diet) > diets.indexOf(current.diet ?? '')
  )
    current.diet = input.diet;
  if (input.allergens?.length)
    current.allergens = [
      ...new Set([...(current.allergens ?? []), ...input.allergens]),
    ];
  for (const key of ['max_total', 'max_eta_minutes', 'max_spice'] as const) {
    if (input[key] !== undefined)
      current[key] = Math.min(current[key] ?? Infinity, input[key]);
  }
  if (input.min_spice !== undefined)
    current.min_spice = Math.max(current.min_spice ?? 0, input.min_spice);
  return current;
}

export function applyLimits(cart: Cart, limits: CartLimits) {
  cart.budget = Math.min(cart.budget, limits.max_total ?? Infinity);
  for (const item of cart.items) {
    if (item.restriction) continue;
    const excluded = item.allergens.find((a) => limits.allergens?.includes(a));
    if (excluded)
      item.restriction = 'Dish contains excluded allergen: ' + excluded;
    else if (limits.diet && !permitsDiet(limits.diet, item))
      item.restriction = 'Dish conflicts with this order’s diet';
    else if (cart.eta_minutes > (limits.max_eta_minutes ?? Infinity))
      item.restriction = 'Delivery exceeds this order’s time limit';
    else if (
      item.spice_level < (limits.min_spice ?? 0) ||
      item.spice_level > (limits.max_spice ?? 5)
    )
      item.restriction = 'Dish conflicts with this order’s spice limit';
  }
  cart.checkout_ready &&=
    cart.total <= cart.budget && cart.items.every((i) => !i.restriction);
}
