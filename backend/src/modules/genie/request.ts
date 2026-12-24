import type { RestaurantResult } from '../catalogue/contracts.js';
import { permitsDiet } from '../catalogue/policy.js';
import { normalizeAllergen } from '../identity/profile.js';
import dishes from '../../../../twiggy_genie_v1/dishes.json' with { type: 'json' };
import type { Cart } from '../ordering/contracts.js';

export type Choice = RestaurantResult['dishes'][number] & {
  restaurant_id: string;
  restaurant_name: string;
  quantity?: number;
};

// A vague adjective alone gives no usable search filter.
export function needsClarification(message: string) {
  return /^(?:(?:please|find|suggest|order|show|get|me|i|want|a|some|something|anything|food|meal|nice|good|tasty|delicious|yummy|to|eat)\b[\s.!?]*)+$/i.test(
    message,
  );
}

// Expose at most one kind of edit, and only for an explicit request.
export function editFor(message: string) {
  const command = message.replace(
    /^(?:yes,? but |can you |could you |please )+/i,
    '',
  );
  if (/^(?:remove|delete)\b/i.test(command)) return 'remove_from_cart';
  if (/^(?:update|swap|replace|change|make it|make that)\b/i.test(command))
    return 'update_cart_item';
  if (/^(?:order|add|get me|i(?:'d| would) like to order)\b/i.test(command))
    return 'add_to_cart';
}

// Only a short, standalone dish and portion count can imply a cart edit.
// The caller still has to verify the actual dish name through MCP.
export function portionOrder(message: string) {
  const text = message
    .toLowerCase()
    .trim()
    .replace(/^(?:please )?(?:add |order |get me )?/, '')
    .replace(/[, ]*please[.!]?$|[.!]$/, '')
    .trim();
  const suffix = /^([a-z ]{2,80}) for (\w+)(?: people)?$/.exec(text);
  const prefix = /^(\w+) ([a-z ]{2,80}?)(?: for the office)?$/.exec(text);
  const count = suffix?.[2] ?? prefix?.[1];
  const dish = suffix?.[1] ?? prefix?.[2];
  if (
    !dish ||
    !count ||
    /\b(show|find|suggest|search|recommend|not|no|or|and|for|without|under|from|options|people)\b/.test(
      dish,
    )
  )
    return;
  const quantity = portions(count);
  if (!quantity) return;
  return { query: dish.replace(/s$/, ''), quantity };
}

export const numberWords =
  'zero one two three four five six seven eight nine ten'.split(' ');

function portions(text: string) {
  const count = text.toLowerCase().replace(/ portions?[.!]?$/, '');
  const quantity = /^\d{1,2}$/.test(count)
    ? Number(count)
    : numberWords.indexOf(count);
  return quantity > 0 ? quantity : undefined;
}

export function restaurantReference(message: string) {
  return /\b(?:from|at) (?:restaurant )?(r\d{3}|[a-z ]{2,60}? \d+)\b/i.exec(
    message,
  );
}

const cuisinePattern =
  /\b(south indian|north indian|chinese|street food|seafood|dessert)s?\b/;
const dishPattern =
  /\b((?:(?:chicken|paneer|mutton|egg|veg dum) )?biryani|(?:(?:egg|schezwan) )?fried rice|(?:prawn )?curry|(?:masala )?dosa|idli|noodles|salad)s?\b/;
const priceSuffix =
  /(?:^| )(?:under|below|less than|within|up to|at most)\s*₹?\s*\d{1,7}[.!?]?$/i;

// Explanations only. Availability and permission to order still come from MCP.
export function commonAllergens(menu: { name: string; allergens: string[] }[]) {
  const index = new Map<string, string[]>();
  for (const { name, allergens } of menu) {
    const dish = name.split(' (')[0].toLowerCase();
    const previous = index.get(dish);
    index.set(
      dish,
      previous ? previous.filter((a) => allergens.includes(a)) : allergens,
    );
  }
  return index;
}

const menuAllergens = commonAllergens(dishes);

export function allergyConflict(message: string, exclusions: string[]) {
  const text = message
    .toLowerCase()
    .replace(/\bcurries\b/g, 'curry')
    .replace(/[-\s]+/g, ' ');
  for (const [dish, allergens] of menuAllergens) {
    const allergen = allergens.find((a) => exclusions.includes(a));
    if (!allergen || !/^[a-z ]+$/.test(dish)) continue;
    const match = new RegExp(`\\b${dish}s?\\b`).exec(text);
    if (!match) continue;
    // A dish mentioned as an exclusion or a removal is not a request for it.
    const before = text.slice(0, match.index);
    if (
      /\b(no|not|without|avoid|exclude|remove|delete|instead of|allergic to|don't want|don’t want)\s+(?:any |the )?$/.test(
        before,
      )
    )
      continue;
    return { dish, allergen };
  }
}

// Only bypass the model when the entire request maps to a read-only MCP search.
// requestLimits owns the filters. Never drop an unrecognized qualifier.
export function directSearch(message: string, limits: Constraints) {
  let text = message
    .toLowerCase()
    .replace(
      /^(?:please )?(?:show (?:me )?|find |suggest |i want )?(?:a |some )?/,
      '',
    )
    .replace(/[.!?]$/, '')
    .replace(/,? please$/, '');
  if (limits.max !== undefined) text = text.replace(priceSuffix, '');
  const exclusion =
    /,? (?:(?:no|without|avoid|i am allergic to) ([a-z_]+(?: nuts?)?)|([a-z_]+(?: nuts?)?)[- ]free)$/.exec(
      text,
    );
  if (exclusion) {
    const allergen = normalizeAllergen(exclusion[1] ?? exclusion[2]);
    if (!limits.excluded?.includes(allergen)) return;
    text = text.slice(0, exclusion.index);
  }
  if (
    limits.diet &&
    /^(?:jain|veg|vegetarian) (?:food|meal|breakfast|lunch|dinner)$/.test(text)
  )
    return { meal: true };
  const cuisine = cuisinePattern.exec(text);
  if (cuisine && (text === cuisine[0] || text === cuisine[0] + ' food'))
    return { cuisine: cuisine[1] };
  const dish = dishPattern.exec(text);
  if (dish && text === dish[0]) return { dish: dish[1] };
}

// Older conversations stored true for a simple yes/no offer.
export type Offer =
  | true
  | { quantity: number; query?: string }
  | { ask: 'quantity' }
  | { ask: 'price'; previousMax?: number };

export function alternativeReply(message: string, offer?: Offer) {
  if (!offer) return;
  if (offer !== true && 'ask' in offer) {
    if (offer.ask === 'price') {
      if (priceSuffix.exec(message)?.index === 0)
        return { quantity: 1, previousMax: offer.previousMax };
      return;
    }
    const quantity = portions(message);
    if (quantity) return { quantity };
    return;
  }
  if (/^(?:yes|show alternatives)[.!]?$/i.test(message))
    return offer === true ? { quantity: 1 } : offer;
}

// Keep named targets on this search only. An explicit follow-up may change them.
export function requestedMenu(message: string) {
  const text = message.toLowerCase();
  const source = restaurantReference(text);
  const food = source ? text.replace(source[0], '') : text;
  const cuisine = cuisinePattern.exec(food)?.[1];
  const dish = dishPattern.exec(food)?.[1];
  if (!source && !cuisine && !dish) return;
  return (restaurant: RestaurantResult, name: string) =>
    (!source ||
      [restaurant.name, restaurant.id].some(
        (value) => value.toLowerCase() === source[1],
      )) &&
    (!cuisine || restaurant.cuisine.toLowerCase().startsWith(cuisine)) &&
    (!dish || name.toLowerCase().includes(dish));
}

export type Constraints = {
  max?: number;
  maxEta?: number;
  diet?: 'jain' | 'veg';
  excluded?: string[];
  spicy?: boolean;
};

// The thread may narrow the saved profile, never relax it.
export function requestLimits(message: string, previous: Constraints = {}) {
  const price =
    /\b(under|below|less than|within|up to|at most|budget(?: of)?)\s*₹?\s*([\d,]+)\b(?!\s*min)/i.exec(
      message,
    );
  const max = Math.min(
    previous.max ?? Infinity,
    price
      ? Number(price[2].replaceAll(',', '')) -
          Number(/under|below|less than/i.test(price[1]))
      : Infinity,
  );
  const eta = /\b(within|in|under|less than)\s*(\d+)\s*min/i.exec(message);
  const diet =
    previous.diet === 'jain' || /\bjain\b/i.test(message)
      ? 'jain'
      : /\b(?:veg|vegetarian)\b/i.test(
            message.replace(/non[- ]?veg(etarian)?/gi, ''),
          )
        ? 'veg'
        : previous.diet;
  const excluded = new Set(
    Array.from(
      message.matchAll(
        /\b(peanuts?|groundnuts?|tree[ _]nuts?|dairy|milk|eggs?|soy|soya|gluten|shellfish)\b/gi,
      ),
    )
      .filter(
        (m) =>
          /(?:\bno\b|without|avoid|allerg(?:ic|y|ies)|exclude|intolerant to|can(?:not|['’]t) (?:have|eat))[^.,;]{0,40}$/i.test(
            message.slice(0, m.index),
          ) ||
          (/\bkeep\s+$/i.test(message.slice(0, m.index)) &&
            /^\s+out\b/i.test(message.slice(m.index + m[0].length))) ||
          /^(?:[- ]free| allerg(?:y|ies)| intolerance)\b/i.test(
            message.slice(m.index + m[0].length),
          ),
      )
      .map((m) => normalizeAllergen(m[0])),
  );
  for (const allergen of previous.excluded ?? []) excluded.add(allergen);
  const safe = (d: Pick<Choice, 'allergens' | 'veg_type' | 'jain_friendly'>) =>
    (!diet || permitsDiet(diet, d)) &&
    !d.allergens.some((a) => excluded.has(a));
  const maxEta = Math.min(
    previous.maxEta ?? Infinity,
    eta ? Number(eta[2]) - Number(/under|less than/i.test(eta[1])) : Infinity,
  );
  const wantsSpicy =
    (previous.spicy || /\bspicy\b/i.test(message)) &&
    !/(?:\bmilder\b|(?:less|not|mildly|too|non)\W+spicy)/i.test(message);
  const constraints = {
    max: Number.isFinite(max) ? max : undefined,
    maxEta: Number.isFinite(maxEta) ? maxEta : undefined,
    diet,
    excluded: [...excluded],
    spicy: wantsSpicy,
  } satisfies Constraints;
  return {
    previousMax: previous.max,
    constraints,
    accepts: (d: Choice) =>
      safe(d) &&
      d.price <= max &&
      d.eta_minutes <= maxEta &&
      (!wantsSpicy || d.spice_level >= 4),
    fits: (cart: Cart) =>
      cart.total <= max && cart.eta_minutes <= maxEta && cart.items.every(safe),
  };
}
