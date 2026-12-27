import type { Profile } from '../identity/profile.js';
import type { Context } from './conversation.js';

// Match complete messages only. "Hi, find a dosa" is a search.
export function quickTopic(message: string) {
  const normalized = message
    .toLowerCase()
    .replace(/[’]/g, "'")
    .replace(/[.!?,]+$/, '')
    .replace(/\s+/g, ' ')
    .replace(/, /g, ' ')
    .trim();
  if (
    /^(hi|hey|hello|namaste|good (morning|afternoon|evening)|genie)( genie| there)?$/.test(
      normalized,
    )
  )
    return 'HELLO';
  const text = normalized.replace(/^(hi|hey|hello)( there| genie)? /, '');
  if (
    /^(who are you|what is your name|what's your name|introduce yourself)$/.test(
      text,
    )
  )
    return 'ABOUT';
  if (
    /^(help|help me|what can you (do|help (me )?with)|how (does this work|can you help me))$/.test(
      text,
    )
  )
    return 'HELP';
  if (/^(thanks|thank you|thank you so much|thanks a lot)( genie)?$/.test(text))
    return 'THANKS';
  if (/^(help me (pick|choose|decide)|compare (these|them|those))$/.test(text))
    return 'COMPARE';
  if (
    /^(what are my (preferences|filters)|show (me )?my preferences|what('s| is) my budget)$/.test(
      text,
    )
  )
    return 'PREFERENCES';
  if (/^(show (me )?)?(my (recent )?orders|recent orders)$/.test(text))
    return 'ORDERS';
}

// An explicit request for a question or a comparison of displayed prices
// and times should never start a fresh search and renumber the choices.
export function clarifyFirst(message: string, hasList: boolean) {
  if (/\bask me (?:a|one)(?: quick| simple)? question\b/i.test(message))
    return true;
  return (
    hasList &&
    /\bwhich (?:one|of (?:these|those|them))\b/i.test(message) &&
    /\b(cheapest|least expensive|best value|quickest|soonest|fastest|(?:arrive|reach me|get here) first)\b/i.test(
      message,
    )
  );
}

const dietNames = {
  veg: 'vegetarian',
  nonveg: 'non-vegetarian',
  jain: 'Jain',
  eggetarian: 'eggetarian',
};

// Gemini can select an explanation, but cannot supply profile or checkout facts.
export function explain(topic: string, profile: Profile, context: Context) {
  const { city } = profile;
  const { max, excluded, diet, maxEta, spicy } = context.constraints;
  const budget = Math.min(profile.budget, max ?? Infinity);
  const limit = '₹' + budget.toLocaleString('en-IN');
  const end = context.choices.length
    ? 'Say “help me choose” to compare the options, or pick one by number.'
    : 'What are you in the mood for?';
  switch (topic) {
    case 'HELLO':
      return `Hi! I’m Genie. I can help you find food in ${city} within ${limit}. ${end}`;
    case 'ABOUT':
      return `I’m Twiggy Genie, your food ordering assistant. I can help you pick something in ${city} within ${limit}. You’ll see the total before you decide.`;
    case 'HELP':
      return `I can find dishes in ${city}, compare prices and delivery times, and help you edit your cart. I’ll ask before placing a simulated order.\n${context.choices.length ? end : 'Try “Find a meal under ' + limit + '” or tell me a dish you like.'} After ordering a dish twice, try “my usual” or add “from” and the restaurant name.`;
    case 'THANKS':
      return context.choices.length
        ? 'You’re welcome! Take your time choosing.'
        : 'You’re welcome!';
    case 'PREFERENCES': {
      const avoid = [
        ...new Set([...profile.allergens, ...(excluded ?? [])]),
      ].map((a) => a.replace('_', ' '));
      return [
        `You’re ordering in ${city} with a ${limit} limit. Your saved diet is ${dietNames[profile.diet]}.`,
        diet && diet !== profile.diet
          ? `You also asked for ${dietNames[diet]} food.`
          : '',
        avoid.length
          ? `I’ll exclude dishes listing ${new Intl.ListFormat('en', { type: 'disjunction' }).format(avoid)}.`
          : '',
        maxEta ? `You asked for delivery within ${maxEta} minutes.` : '',
        spicy ? 'You asked for spicy food.' : '',
      ]
        .filter(Boolean)
        .join(' ');
    }
    case 'CHECKOUT':
      return 'Choose Review order to see your items, total and delivery estimate. I’ll wait for your approval. Above ₹2,000 I’ll ask twice. Orders are simulated, so you won’t be charged.';
    case 'ORDERS':
      return 'Open Recent orders near your food profile to see your last five orders. Choose Track order for live updates on an active delivery.';
    case 'TRACKING':
      return 'After you place a simulated order, follow the tracking card under the order in chat. If you reload, it checks the latest stage again.';
    case 'OFF_TOPIC':
      return `I’m best at helping you order food. Want to explore some dishes in ${city}?`;
  }
}

export function clarify(profile: Profile, context: Context) {
  const { choices, constraints } = context;
  if (choices.length > 1) {
    const cost = (dish: (typeof choices)[number]) =>
      dish.price * (dish.quantity ?? 1);
    const cheapest = choices.reduce((a, b) => (cost(a) <= cost(b) ? a : b));
    const fastest = choices.reduce((a, b) =>
      a.eta_minutes <= b.eta_minutes ? a : b,
    );
    const option = (dish: typeof cheapest) =>
      'option ' + (choices.indexOf(dish) + 1);
    const tip =
      cheapest === fastest
        ? `${option(cheapest)} was both the cheapest and the quickest at ₹${cost(cheapest)} in ${fastest.eta_minutes} min`
        : `${option(cheapest)} cost the least at ₹${cost(cheapest)} and ${option(fastest)} was the quickest at ${fastest.eta_minutes} min`;
    return `Of those dishes, ${tip}. Which one would you like to try?`;
  }
  const limit = Math.min(profile.budget, constraints.max ?? Infinity);
  return `I’ll keep it within ₹${limit.toLocaleString('en-IN')} in ${profile.city}. Are you looking for a meal or a dessert?`;
}

// Keep a single preference question in Gemini's own words. Restrict the
// vocabulary so a question cannot smuggle in a transaction or menu claim.
const allowed = new Set(
  'what which would do are how is you your prefer like want craving in the mood for a an to or and of something some any today tonight right now have mind feel feeling kind type more rather go with looking there specific particular food dish cuisine flavour flavor taste meal snack dessert breakfast lunch dinner light filling hearty comforting sweet savoury savory spicy mild crunchy crispy soft warm cold quick budget price range time delivery'.split(
    ' ',
  ),
);
export function preferenceQuestion(text: string) {
  if (
    text.length > 120 ||
    !/^(what|which|would|do|are|how|is) [a-z ,'-]+\?$/i.test(text)
  )
    return;
  const words = text.toLowerCase().match(/[a-z']+/g) ?? [];
  if (words.length >= 3 && words.every((word) => allowed.has(word)))
    return text;
}
