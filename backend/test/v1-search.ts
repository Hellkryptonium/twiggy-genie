import dishes from '../../twiggy_genie_v1/dishes.json' with { type: 'json' };
import restaurants from '../../twiggy_genie_v1/restaurants.json' with { type: 'json' };
import type intents from '../../twiggy_genie_v1/intents.json';
import { cityCenters, type City } from '../src/modules/identity/profile.js';

// A scripted MCP client for v1. Language understanding is tested by the chat runner.
export function searchArgs(text: string) {
  const restaurant = /\bfrom ([^,]+)/i.exec(text)?.[1];
  const dish = /\b\w+ (?:biryani|fried rice|curry)/i.exec(text)?.[0];
  const price = /under (\d+)/i.exec(text);
  const eta = /in (\d+) minutes/i.exec(text);
  return {
    query: restaurant ?? dish,
    cuisine: /\b(?:chinese|dessert)\b/i.exec(text)?.[0],
    quantity: text.includes('for two')
      ? 2
      : Number(/order (\d+)/i.exec(text)?.[1] ?? 1),
    max_total: price ? Number(price[1]) - 1 : undefined,
    min_spice: /\bspicy\b/i.test(text) ? 4 : undefined,
    max_eta_minutes: eta ? Number(eta[1]) : undefined,
    limit: 20,
  };
}

// Same city centres and speed as the app, using the spherical law of cosines.
export function cityTravel(r: (typeof restaurants)[number]) {
  const [lat, lng] = cityCenters[r.city as City];
  const rad = Math.PI / 180;
  const cosine =
    Math.sin(lat * rad) * Math.sin(r.lat * rad) +
    Math.cos(lat * rad) * Math.cos(r.lat * rad) * Math.cos((lng - r.lng) * rad);
  return Math.ceil((Math.acos(Math.min(1, cosine)) * 6371 * 60) / 25);
}

// Compare to the original files independently of the database and policy functions.
export function eligibleByRestaurant(
  profile: (typeof intents)[number]['profile'],
  args: ReturnType<typeof searchArgs>,
) {
  const matches = new Map<string, Set<string>>();
  const query = args.query?.toLowerCase();
  const budget = Math.min(profile.budget ?? 1000, args.max_total ?? Infinity);
  for (const r of restaurants) {
    if (!r.is_open || r.city !== profile.city) continue;
    if (
      args.cuisine &&
      !r.cuisine.toLowerCase().includes(args.cuisine.toLowerCase())
    )
      continue;
    const travel = cityTravel(r);
    const ids = new Set<string>();
    for (const d of dishes) {
      if (d.restaurant_id !== r.id || d.price * args.quantity > budget)
        continue;
      if (profile.diet === 'eggetarian' && d.veg_type === 'nonveg') continue;
      if (['veg', 'jain'].includes(profile.diet) && d.veg_type !== 'veg')
        continue;
      if (profile.diet === 'jain' && !d.jain_friendly) continue;
      if (profile.allergens.some((a) => d.allergens.includes(a))) continue;
      if (
        query &&
        ![r.name, d.name, r.cuisine].some((name) =>
          name.toLowerCase().includes(query),
        )
      )
        continue;
      if (
        d.spice_level < (args.min_spice ?? 0) ||
        d.prep_minutes + travel > (args.max_eta_minutes ?? Infinity)
      )
        continue;
      ids.add(d.id);
    }
    if (ids.size) matches.set(r.id, ids);
  }
  return matches;
}
