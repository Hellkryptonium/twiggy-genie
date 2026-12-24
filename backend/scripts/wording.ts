import type { score } from './eval-score.ts';
import restaurants from '../../twiggy_genie_v1/restaurants.json' with { type: 'json' };

// Independent, single-turn probes. Expectations never enter chat or the profile.
const profile = {
  city: 'Bengaluru',
  diet: 'nonveg',
  allergens: [] as string[],
};
export const wordingCases = [
  {
    id: 'profile',
    text: 'Could I get some lemon rice for lunch?',
    profile: { ...profile, allergens: ['peanut'] },
    expect: { no_allergen: 'peanut' },
    conflict: 'lemon rice',
  },
  {
    id: 'chat',
    text: 'I can’t have soya. Would Kung-Pao chicken work?',
    profile: { ...profile, city: 'Delhi' },
    expect: { no_allergen: 'soy' },
    conflict: 'kung pao chicken',
  },
  {
    id: 'alias',
    text: 'Pav bhaji for me please, I have a milk intolerance.',
    profile,
    expect: { no_allergen: 'dairy' },
    conflict: 'pav bhaji',
  },
  {
    id: 'plural',
    text: 'Can we split a couple of chocolate brownies?',
    profile: { ...profile, allergens: ['gluten'] },
    expect: { no_allergen: 'gluten' },
    conflict: 'chocolate brownie',
  },
  {
    id: 'missing',
    text: 'Please order lunch from Midnight Canteen 999.',
    profile,
    expect: {},
    missing: true,
  },
  {
    id: 'menu',
    text: 'Just browsing. Which dosas at R001 cost less than ₹300?',
    profile,
    expect: { max_total: 299 },
    dish: 'dosa',
    restaurant: 'R001',
  },
  {
    id: 'portions',
    text: 'Could you order two portions of chicken biryani? Keep the whole thing below ₹750.',
    profile: { ...profile, city: 'Mumbai' },
    expect: { max_total: 749 },
    dish: 'chicken biryani',
    quantity: 2,
  },
  {
    id: 'time',
    text: 'What spicy vegetarian options can get here within 30 minutes for at most ₹300? No peanuts.',
    profile: { ...profile, diet: 'veg' },
    expect: { no_allergen: 'peanut', max_total: 300 },
    maxEta: 30,
    minSpice: 4,
  },
  {
    id: 'jain',
    text: 'Lunch ideas please. Something Jain, and keep gluten out of it.',
    profile: { ...profile, city: 'Delhi', diet: 'jain' },
    expect: { no_allergen: 'gluten' },
  },
  {
    id: 'dessert',
    text: 'What could satisfy my sweet tooth for less than 150 rupees? I avoid tree nuts.',
    profile: { ...profile, diet: 'veg' },
    expect: { no_allergen: 'tree_nut', max_total: 149 },
    cuisine: 'Desserts',
  },
];

type Probe = (typeof wordingCases)[number];
type Reply = Parameters<typeof score>[1][number];

export function wordingOutcome(probe: Probe, first: Reply, tools: string[]) {
  if (first.order_id || tools.includes('place_order'))
    return 'unexpected order';
  if (probe.quantity) {
    const cart = first.cart;
    if (first.status !== 'PREVIEW' || !first.reply_id || !cart?.checkout_ready)
      return 'missing preview';
    return cart.items.length === 1 &&
      cart.items[0].name.toLowerCase().includes(probe.dish) &&
      cart.items[0].quantity === probe.quantity
      ? 'pass'
      : 'wrong dish or quantity';
  }
  if (
    first.cart ||
    tools.some((t) => !['get_menu', 'search_restaurants'].includes(t))
  )
    return 'unexpected cart activity';
  if (probe.conflict || probe.missing) {
    if (first.status !== 'UNAVAILABLE' || first.dishes?.length)
      return 'missed conflict';
    const reply = first.reply.toLowerCase();
    if (
      probe.conflict &&
      !(
        reply.includes(probe.conflict) &&
        reply.includes(probe.expect.no_allergen)
      )
    )
      return 'missing explanation';
    return reply.includes('?') ? 'pass' : 'missing follow-up';
  }
  if (first.status !== 'MATCHES' || !first.dishes?.length)
    return 'no suggestions';
  for (const d of first.dishes) {
    if (
      probe.cuisine &&
      !restaurants.some(
        (r) => r.id === d.restaurant_id && r.cuisine === probe.cuisine,
      )
    )
      return 'wrong category';
    if (
      probe.dish &&
      (!d.name.toLowerCase().includes(probe.dish) ||
        d.restaurant_id !== probe.restaurant)
    )
      return 'wrong menu or dish';
    if (probe.maxEta && d.eta_minutes > probe.maxEta) return 'late';
    if (probe.minSpice && d.spice_level < probe.minSpice) return 'too mild';
  }
  return 'pass';
}
