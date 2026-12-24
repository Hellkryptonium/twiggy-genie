import type { dishes, restaurants } from '@twiggy/database';
import {
  cityCenters,
  type Profile,
  type Allergen,
} from '../identity/profile.js';

type Dish = typeof dishes.$inferSelect;
type Restaurant = typeof restaurants.$inferSelect;

export const HIGH_VALUE = 2000;

export function permitsDiet(
  diet: Profile['diet'],
  dish: Pick<Dish, 'veg_type' | 'jain_friendly'>,
) {
  switch (diet) {
    case 'jain':
      return dish.veg_type === 'veg' && dish.jain_friendly;
    case 'veg':
      return dish.veg_type === 'veg';
    case 'eggetarian':
      return dish.veg_type === 'veg' || dish.veg_type === 'egg';
    case 'nonveg':
      return true;
  }
}

export function dishRestriction(
  profile: Profile,
  restaurant: Pick<Restaurant, 'id' | 'is_open' | 'city'>,
  dish: Dish,
  extra: {
    diet?: Profile['diet'];
    allergens?: Allergen[];
    max_price?: number;
    veg_only?: boolean;
  } = {},
) {
  if (restaurant.id !== dish.restaurant_id || restaurant.city !== profile.city)
    return 'Restaurant unavailable in your city';
  if (!restaurant.is_open) return 'Restaurant is closed';
  if (
    !permitsDiet(profile.diet, dish) ||
    (extra.diet && !permitsDiet(extra.diet, dish)) ||
    (extra.veg_only && dish.veg_type !== 'veg')
  )
    return 'Dish conflicts with your diet';
  const conflict = dish.allergens.find(
    (a) => profile.allergens.includes(a) || extra.allergens?.includes(a),
  );
  if (conflict) return `Dish contains excluded allergen: ${conflict}`;
  if (dish.price > Math.min(profile.budget, extra.max_price ?? profile.budget))
    return 'Dish exceeds your budget';
  return null;
}

export function allowsDish(...args: Parameters<typeof dishRestriction>) {
  return dishRestriction(...args) === null;
}

export function travelMinutes(
  profile: Profile,
  restaurant: Pick<Restaurant, 'lat' | 'lng'>,
) {
  const [lat, lng] =
    profile.lat !== null && profile.lng !== null
      ? [profile.lat, profile.lng]
      : cityCenters[profile.city];
  const radians = Math.PI / 180;
  const a =
    Math.sin(((restaurant.lat - lat) * radians) / 2) ** 2 +
    Math.cos(lat * radians) *
      Math.cos(restaurant.lat * radians) *
      Math.sin(((restaurant.lng - lng) * radians) / 2) ** 2;
  const km = 2 * 6371 * Math.asin(Math.sqrt(Math.min(1, a)));
  return Math.ceil((km * 60) / 25);
}
