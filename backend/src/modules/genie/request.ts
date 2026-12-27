import type { RestaurantResult } from '../catalogue/contracts.js';
import { permitsDiet } from '../catalogue/policy.js';
import { normalizeAllergen } from '../identity/profile.js';
import dishes from '../../../../twiggy_genie_v1/dishes.json' with { type: 'json' };
import restaurants from '../../../../twiggy_genie_v1/restaurants.json' with { type: 'json' };
import type { Cart } from '../ordering/contracts.js';
import type { MealPeriod } from './meal-time.js';

export type Choice = RestaurantResult['dishes'][number] & {
  restaurant_id: string;
  restaurant_name: string;
  quantity?: number;
};

// A vague adjective alone gives no usable search filter.
export function needsClarification(message: string) {
  return /^(?:(?:please|find|suggest|order|show|get|give|me|i|want|a|some|something|anything|food|meal|nice|good|tasty|delicious|yummy|to|eat)\b[\s.!?]*)+$/i.test(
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

// Recognise a menu item followed by a branch name even without "from" or a number.
const venues = [
  ...new Set(restaurants.map((r) => r.name.replace(/ \d+$/, ''))),
];
export function dishAtVenue(message: string) {
  const text = message.toLowerCase().replace(/[.!?]$/, '');
  const venue = venues.find((name) => text.endsWith(' ' + name.toLowerCase()));
  if (!venue) return;
  const dish = text
    .slice(0, -venue.length)
    .trim()
    .replace(/ (?:at|from)$/, '')
    .replace(/^(?:find|show me|order|add) (?:a |an )?/, '');
  if (menuAllergens.has(dish)) return { dish, venue };
}

const dishTerms = new Set(
  [...menuAllergens.keys()].flatMap((name) =>
    name.split(' ').map((_, i) => name.split(' ').slice(i).join(' ')),
  ),
);
export function rejectedDishes(message: string) {
  const text = message.toLowerCase().replace(/[’]/g, "'");
  const rejected = new Set<string>();
  for (const m of text.matchAll(
    /\b(?:other than|anything but|except(?: for)?|instead of|avoid|don't want|no more|no|not)\s+(?:(?:a|the|any|more)\s+)?(?=([a-z ]+))/g,
  )) {
    const target = m[1].trim();
    for (const term of dishTerms) {
      if (
        target === term ||
        target === term + 's' ||
        target.startsWith(term + ' ')
      )
        rejected.add(term);
    }
  }
  return [...rejected];
}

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

// requestLimits owns the filters. Never drop an unrecognized qualifier.
function searchSubject(message: string, limits: Constraints) {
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
  return text;
}

// Gemini can pick the first cards. Repeat only a request fully covered by the saved filters.
export function canRepeatSpicySearch(message: string, limits: Constraints) {
  const text = searchSubject(message, limits);
  return limits.spicy && (text === 'spicy' || text === 'something spicy');
}

// A mixed request must not fall through to an ordinary model-directed add.
export function usualRequest(message: string, limits: Constraints) {
  const normalized = message.replaceAll('’', "'").replace(/\s+/g, ' ').trim();
  if (/^(?:the )?same (?:as )?yesterday\b/i.test(normalized)) {
    const subject = searchSubject(
      normalized.replace(/,? but /i, ' ').replace(/nothing with /i, 'without '),
      limits,
    );
    return subject && /^(?:the )?same (?:as )?yesterday$/.test(subject)
      ? { yesterday: true }
      : { clarify: true, yesterday: true };
  }
  if (!/\b(?:my usual|what do i usually order)\b/i.test(normalized)) return;
  const subject = searchSubject(normalized, limits);
  const variation =
    subject &&
    /^(?:something (?:like|similar to) )?my usual(?: from ([a-z0-9' &-]+?))?(?:,? but (?:something )?(cheaper|less spicy|different))?$/.exec(
      subject,
    );
  if (variation && (variation[2] || subject.startsWith('something ')))
    return { restaurant: variation[1], variation: variation[2] ?? 'different' };
  const match =
    subject &&
    /^(?:(?:(?:get(?: me)?|order|what's|what is) )?my usual(?: order)?|what do i usually order)(?: (?:from|at) ([a-z0-9' &-]+))?$/.exec(
      subject,
    );
  return match ? { restaurant: match[1] } : { clarify: true };
}

// Only bypass the model when the entire request maps to a read-only MCP search.
export function directSearch(message: string, limits: Constraints) {
  const text = searchSubject(message, limits);
  if (!text) return;
  const timed =
    /^(?:(jain|veg|vegetarian|(?:something )?non[- ]?veg(?:etarian)?) )?(breakfast|lunch|dinner|(?:evening )?snacks?)$/.exec(
      text,
    );
  if (timed) {
    const period: MealPeriod =
      timed[2] === 'breakfast' || timed[2] === 'lunch' || timed[2] === 'dinner'
        ? timed[2]
        : 'snack';
    if (timed[1]?.includes('non'))
      return { meal: true, period, nonvegOnly: true } as const;
    if (!timed[1] || limits.diet) return { meal: true, period } as const;
  }
  if (
    /^what should i eat(?: (?:right )?now| in this weather)?$/.test(text) ||
    /^(?:something|meal) for this weather$/.test(text)
  )
    return { meal: true, checkCart: true };
  // A profile permits a range of foods. An explicit request narrows this search.
  if (
    /^(?:something )?non[- ]?veg(?:etarian)?(?: (?:food|meal|dishes|options))?$/.test(
      text,
    )
  )
    return { meal: true, nonvegOnly: true };
  if (
    /^(?:full )?meal$/.test(text) ||
    (limits.diet && /^(?:jain|veg|vegetarian) (?:food|meal)$/.test(text))
  )
    return { meal: true };
  const cuisine = cuisinePattern.exec(text);
  if (cuisine && (text === cuisine[0] || text === cuisine[0] + ' food'))
    return { cuisine: cuisine[1] };
  const dish = dishPattern.exec(text);
  if (dish && text === dish[0]) return { dish: dish[1] };
  if (text === message.toLowerCase() && menuAllergens.has(text))
    return { dish: text };
}

// Require both permission to choose and an explicit cart action.
export function pickForCart(message: string) {
  return /^(?:please |just )?(?:(?:give me|choose|pick) anything and (?:put|add) it (?:in|to) (?:my|the) cart|add anything to (?:my|the) cart)[.!]?$/i.test(
    message,
  );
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
  const pair = dishAtVenue(message);
  if (pair)
    return (r: RestaurantResult, name: string) =>
      r.name.replace(/ \d+$/, '') === pair.venue &&
      name.toLowerCase().includes(pair.dish);
  const source = restaurantReference(text);
  const food = source ? text.replace(source[0], '') : text;
  const cuisine = cuisinePattern.exec(food)?.[1];
  const rejected = rejectedDishes(message);
  const dish = [...food.matchAll(new RegExp(dishPattern, 'g'))]
    .map((m) => m[1])
    .find((d) => !rejected.some((term) => d.includes(term)));
  if (!source && !cuisine && !dish && !rejected.length) return;
  return (restaurant: RestaurantResult, name: string) =>
    (!source ||
      [restaurant.name, restaurant.id].some(
        (value) => value.toLowerCase() === source[1],
      )) &&
    (!cuisine || restaurant.cuisine.toLowerCase().startsWith(cuisine)) &&
    (!dish || name.toLowerCase().includes(dish)) &&
    !rejected.some((term) => name.toLowerCase().includes(term));
}

export type Constraints = {
  omit?: string[];
  max?: number;
  maxEta?: number;
  diet?: 'jain' | 'veg';
  excluded?: string[];
  spicy?: boolean;
};

export type ParsedFilters = Pick<Constraints, 'max' | 'excluded' | 'spicy'>;

// A quoted menu price alone is not a budget. A stated limit or an all-in
// amount applies to the whole cart, even if Gemini later suggests CHEAPER.
function chatBudget(text: string) {
  const normalized = text
    .replace(/\b(?:rs\.?|inr)\s*(?=\d)/gi, '₹')
    .replace(/\b(budget|limit|cap) from ₹?\s*[\d,]+ to\b/gi, '$1 to')
    .replace(
      /\b(?:budget|limit|cap)\b\s*(?:is|of|to|=|:|(?:just )?dropped to)?\s*(?:now\s+)?(?:only\s+)?(?=₹?\s*\d)/gi,
      'at most ',
    )
    .replace(
      /\b(?:can (?:only )?spend|can only afford|no more than|max(?:imum)?|only have)\s+(?=₹?\s*\d)/gi,
      'at most ',
    )
    .replace(
      /(?:₹\s*|\b)(\d[\d,]*)\s+(?:including|incl\.?|with|after)\s+(?:all\s+)?(?:delivery\s+)?(?:fees?|charges?|tax(?:es)?|delivery)\b/gi,
      '₹$1 total',
    );
  const bound =
    /\b(under|below|less than|within|up to|at most)\s*₹?\s*(\d[\d,]*)\b(?!\s*min)/i.exec(
      normalized,
    );
  const total =
    /₹\s*(\d[\d,]*)\s*(?:max(?:imum)?|all[ -]in|(?:in )?total|or less|is my (?:budget|limit))\b/i.exec(
      normalized,
    );
  const price = bound ?? total;
  if (!price) return;
  const value = (amount: string) => Number(amount.replaceAll(',', ''));
  const max = Math.min(
    bound
      ? value(bound[2]) - Number(/under|below|less than/i.test(bound[1]))
      : Infinity,
    total ? value(total[1]) : Infinity,
  );
  const rest = normalized.replace(price[0], '').replace(/[,.!]/g, ' ').trim();
  return {
    max,
    standalone:
      /^(?:(?:actually|please|change|set|update|reduce|lower|my|new|the|i|now|just|only|instead|in|total|max|maximum|keep|it)\b\s*)*$/i.test(
        rest,
      ),
  };
}

// The thread may narrow the saved profile, never relax it.
export function requestLimits(
  message: string,
  previous: Constraints = {},
  parsed: ParsedFilters = {},
) {
  const normalized = message.replace(/\bhalf an hour\b/gi, '30 minutes');
  const price = chatBudget(normalized);
  const max = Math.min(
    previous.max ?? Infinity,
    parsed.max ?? Infinity,
    price?.max ?? Infinity,
  );
  const eta = /\b(within|in|under|less than)\s*(\d+)\s*min/i.exec(normalized);
  const diet =
    previous.diet === 'jain' || /\bjain\b/i.test(message)
      ? 'jain'
      : /\b(?:veg|vegetarian)\b/i.test(
            message.replace(/non[- ]?veg(etarian)?/gi, ''),
          )
        ? 'veg'
        : previous.diet;
  const excluded = new Set([
    ...(previous.excluded ?? []),
    ...(parsed.excluded ?? []),
  ]);
  let lastExclusion: number | undefined;
  for (const match of message.matchAll(
    /\b(peanuts?|groundnuts?|tree[ _]nuts?|dairy|milk|eggs?|soy|soya|gluten|shellfish)\b/gi,
  )) {
    const before = message.slice(0, match.index);
    const end = match.index + match[0].length;
    const after = message.slice(end);
    // Only carry a negative through an uninterrupted list of allergens.
    const inList =
      lastExclusion !== undefined &&
      /^\s*(?:,\s*(?:(?:or|and)\s+)?|(?:or|and)\s+)$/i.test(
        message.slice(lastExclusion, match.index),
      );
    if (
      inList ||
      /\bnothing\s+(?:with|containing|that\s+contains)\s+$/i.test(before) ||
      /(?:\bno\b|without|avoid|leave out|steer clear of|allerg(?:ic|y|ies)|exclude|intolerant to|can(?:not|['’]t) (?:have|eat))[^.,;]{0,40}$/i.test(
        before,
      ) ||
      (/\bkeep\s+$/i.test(before) && /^\s+out\b/i.test(after)) ||
      /^(?:[- ]free| allerg(?:y|ies)| intolerance)\b/i.test(after)
    ) {
      excluded.add(normalizeAllergen(match[0]));
      lastExclusion = end;
    }
  }
  const safe = (d: Pick<Choice, 'allergens' | 'veg_type' | 'jain_friendly'>) =>
    (!diet || permitsDiet(diet, d)) &&
    !d.allergens.some((a) => excluded.has(a));
  const maxEta = Math.min(
    previous.maxEta ?? Infinity,
    eta ? Number(eta[2]) - Number(/under|less than/i.test(eta[1])) : Infinity,
  );
  const wantsSpicy =
    (previous.spicy || parsed.spicy || /\bspicy\b/i.test(message)) &&
    !/(?:\bmilder\b|(?:less|not|mildly|too|non)\W+spicy)/i.test(message);
  const constraints = {
    omit: previous.omit,
    max: Number.isFinite(max) ? max : undefined,
    maxEta: Number.isFinite(maxEta) ? maxEta : undefined,
    diet,
    excluded: [...excluded],
    spicy: wantsSpicy,
  } satisfies Constraints;
  return {
    budgetOnly: price?.standalone,
    previousMax: previous.max,
    constraints,
    accepts: (d: Choice) =>
      safe(d) &&
      !constraints.omit?.some((term) => d.name.toLowerCase().includes(term)) &&
      d.price <= max &&
      d.eta_minutes <= maxEta &&
      (!wantsSpicy || d.spice_level >= 4),
    fits: (cart: Cart) =>
      cart.total <= max && cart.eta_minutes <= maxEta && cart.items.every(safe),
  };
}
