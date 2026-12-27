import type { RestaurantResult } from '../catalogue/contracts.js';
import dishes from '../../../../twiggy_genie_v1/dishes.json' with { type: 'json' };
import {
  allergyConflict,
  canRepeatSpicySearch,
  commonAllergens,
  alternativeReply,
  directSearch,
  dishAtVenue,
  rejectedDishes,
  editFor,
  portionOrder,
  requestedMenu,
  requestLimits,
  usualRequest,
  needsClarification,
  type Choice,
} from './request.js';

const dish: Choice = {
  id: 'D0001',
  restaurant_id: 'R001',
  restaurant_name: 'Test',
  name: 'Dosa',
  price: 300,
  eta_minutes: 22,
  veg_type: 'veg',
  jain_friendly: false,
  allergens: [],
  spice_level: 4,
  prep_minutes: 10,
  rating: 4,
};

describe('Constraints for one Genie turn', () => {
  it('only repeats a spicy search when the stored filters cover the whole request', () => {
    const repeat = (message: string) =>
      canRepeatSpicySearch(message, requestLimits(message).constraints);
    expect(repeat('Show me something spicy under ₹300.')).toBe(true);
    expect(repeat('Something spicy without peanuts')).toBe(true);
    expect(repeat('Something spicy from Royal Point 3')).toBe(false);
    expect(repeat('Something spicy but light')).toBe(false);
  });

  it('keeps the restaurant on a usual request and asks before handling mixed instructions', () => {
    const parse = (text: string) =>
      usualRequest(text, requestLimits(text).constraints);
    expect(parse('What’s my usual?')).toEqual({ restaurant: undefined });
    expect(parse('What do I usually order at R003?')).toEqual({
      restaurant: 'r003',
    });
    expect(
      parse('Please order my usual from ROYAL POINT 3 without soy under ₹300.'),
    ).toEqual({ restaurant: 'royal point 3' });
    expect(
      parse('Order my usual, but something vegetarian for my friend too'),
    ).toEqual({ clarify: true });
    expect(parse('My usual without sesame')).toEqual({ clarify: true });
    expect(parse('Same as yesterday, but nothing with peanuts.')).toEqual({
      yesterday: true,
    });
    expect(parse('Same as yesterday without sesame')).toMatchObject({
      clarify: true,
    });
    expect(parse('What do I like?')).toBeUndefined();
  });
  it('only explains allergens present on every v1 variant of each named dish', () => {
    const names = new Set(
      dishes.map((d) => d.name.split(' (')[0].toLowerCase()),
    );
    for (const name of names) {
      const variants = dishes.filter(
        (d) => d.name.split(' (')[0].toLowerCase() === name,
      );
      for (const allergen of new Set(variants.flatMap((d) => d.allergens))) {
        const shared = variants.every((d) => d.allergens.includes(allergen));
        expect(allergyConflict('Order ' + name, [allergen]), name).toEqual(
          shared ? { dish: name, allergen } : undefined,
        );
      }
    }
  });
  it('does not generalize a single variant’s warning to an entire dish', () => {
    expect(
      commonAllergens([
        { name: 'House Bowl', allergens: ['egg', 'soy'] },
        { name: 'House Bowl (Large)', allergens: ['soy', 'peanut'] },
      ]).get('house bowl'),
    ).toEqual(['soy']);
  });
  it.each([
    [
      "I can't eat groundnuts. Is lemon-rice an option?",
      'lemon rice',
      'peanut',
    ],
    [
      'Could we get Rava Upma? I’m intolerant to gluten.',
      'rava upma',
      'gluten',
    ],
    ['Milk intolerance here. How about pav bhaji?', 'pav bhaji', 'dairy'],
    ['Order Kung Pao chicken. I can’t have soya.', 'kung pao chicken', 'soy'],
  ])('checks a restriction in %s', (text, dish, allergen) => {
    expect(
      allergyConflict(text, requestLimits(text).constraints.excluded),
    ).toEqual({ dish, allergen });
  });
  it('recognizes explicit conflicts and leaves exclusions, removals and unrelated dishes alone', () => {
    const text = 'I have a shellfish allergy. Can you find crab masala?';
    expect(
      allergyConflict(text, requestLimits(text).constraints.excluded),
    ).toEqual({ dish: 'crab masala', allergen: 'shellfish' });
    expect(allergyConflict('Find prawn curry', ['peanut'])).toBeUndefined();
    for (const message of [
      'Remove the prawn curry',
      'No crab masala',
      'Show dishes without prawn curry',
      'Fish fry',
      'Anything instead of prawn curry',
    ])
      expect(allergyConflict(message, ['shellfish']), message).toBeUndefined();
  });
  it('recognizes a dish and quantity without treating browsing or questions as consent', () => {
    expect(portionOrder('Chicken biryani for two')).toEqual({
      query: 'chicken biryani',
      quantity: 2,
    });
    expect(portionOrder('3 masala dosas please')).toEqual({
      query: 'masala dosa',
      quantity: 3,
    });
    expect(portionOrder('order 10 paneer biryanis for the office')).toEqual({
      query: 'paneer biryani',
      quantity: 10,
    });
    for (const phrase of [
      'Show chicken biryani for two',
      'Find a dosa for two',
      'dosa for two?',
      'do not order a dosa for two',
      'dosa or idli for two',
      'make it two',
      '0 dosas',
      '100 dosas',
    ])
      expect(portionOrder(phrase)).toBeUndefined();
  });
  const search = (message: string) =>
    directSearch(message, requestLimits(message).constraints);
  it('recognizes a single cuisine or dish with supported search filters', () => {
    expect(search('Show me desserts under ₹200')).toEqual({
      cuisine: 'dessert',
    });
    expect(search('South Indian up to 300')).toEqual({
      cuisine: 'south indian',
    });
    expect(search('Chinese food, I am allergic to soy')).toEqual({
      cuisine: 'chinese',
    });
    expect(search('Suggest masala dosas without milk under 250')).toEqual({
      dish: 'masala dosa',
    });
    expect(search('I want prawn curry')).toEqual({ dish: 'prawn curry' });
    expect(search('egg fried rice please')).toEqual({ dish: 'egg fried rice' });
  });
  it('only strips exclusions and prices that became active constraints', () => {
    expect(search('A vegetarian dinner without dairy under 350')).toEqual({
      meal: true,
      period: 'dinner',
    });
    expect(search('Jain food, gluten free')).toEqual({ meal: true });
    expect(directSearch('Chinese food without soy', {})).toBeUndefined();
    expect(directSearch('dessert under 300', {})).toBeUndefined();
  });
  it('keeps an explicit meal period separate from a general suggestion', () => {
    expect(search('What should I eat now?')).toMatchObject({ meal: true });
    expect(search('Suggest a meal')).toMatchObject({ meal: true });
    expect(search('Suggest lunch')).toEqual({ meal: true, period: 'lunch' });
    expect(search('Vegetarian breakfast under ₹300')).toEqual({
      meal: true,
      period: 'breakfast',
    });
    expect(search('Non-veg dinner')).toEqual({
      meal: true,
      period: 'dinner',
      nonvegOnly: true,
    });
    expect(search('Evening snacks')).toEqual({ meal: true, period: 'snack' });
    expect(search('Biryani')).toEqual({ dish: 'biryani' });
    expect(search('Something nice')).toBeUndefined();
    expect(search('Suggest a low-carb dinner')).toBeUndefined();
  });
  it('leaves edits, comparisons and unrecognized qualifiers to existing flows', () => {
    for (const text of [
      'dessert under 20 minutes',
      'dessert under 150 without dairy',
      'order dessert under 150',
      'get me a light Jain lunch',
      'add egg fried rice',
      'dosa or idli',
      'dosa at R001',
      'vegetarian dinner without sesame',
      'no egg fried rice please',
      'something like prawn curry',
      'chicken biryani for two',
      'Chinese food, no soy and no gluten',
      'the cheapest Chinese food',
    ])
      expect(search(text), text).toBeUndefined();
  });
  it('requires a specific answer to a price or quantity question', () => {
    const price = { ask: 'price', previousMax: 200 } as const;
    const count = { ask: 'quantity' } as const;
    expect(alternativeReply('yes', price)).toBeUndefined();
    expect(alternativeReply('yes', count)).toBeUndefined();
    expect(alternativeReply('under 300 and order', price)).toBeUndefined();
    expect(alternativeReply('under 300', price)).toEqual({
      quantity: 1,
      previousMax: 200,
    });
    expect(alternativeReply('100', count)).toBeUndefined();
    expect(alternativeReply('4', count)).toEqual({ quantity: 4 });
    expect(alternativeReply('yes')).toBeUndefined();
  });
  it('asks for a usable preference before running an unfiltered search', () => {
    expect(needsClarification('something nice')).toBe(true);
    expect(needsClarification('Please get me something tasty!')).toBe(true);
    expect(needsClarification('something spicy under 300')).toBe(false);
    expect(requestLimits('spicy').accepts({ ...dish, spice_level: 2 })).toBe(
      false,
    );
  });
  it('matches the requested restaurant, cuisine and dish independently of model ranking', () => {
    const menu: RestaurantResult = {
      id: 'R007',
      name: 'Dosa Junction 7',
      city: 'Bengaluru',
      cuisine: 'Desserts',
      is_open: true,
      rating: 4,
      travel_minutes: 10,
      dishes: [],
    };
    const dessert = requestedMenu('Find desserts at Dosa Junction 7');
    expect(dessert?.(menu, 'Gulab Jamun')).toBe(true);
    expect(dessert?.({ ...menu, cuisine: 'Street Food' }, 'Pani Puri')).toBe(
      false,
    );
    expect(
      dessert?.({ ...menu, name: 'Dosa Junction 70' }, 'Gulab Jamun'),
    ).toBe(false);
    const rice = requestedMenu('Egg fried rice please');
    const chinese = { ...menu, cuisine: 'Chinese' };
    expect(rice?.(chinese, 'Egg Fried Rice (Large)')).toBe(true);
    expect(rice?.(chinese, 'Schezwan Fried Rice')).toBe(false);
    expect(requestedMenu('a light lunch')).toBeUndefined();
  });
  it('distinguishes browsing from requests to change the cart', () => {
    expect(editFor('Show me a dosa')).toBeUndefined();
    expect(editFor('Do not order the dosa')).toBeUndefined();
    expect(editFor('Please order a dosa')).toBe('add_to_cart');
    expect(editFor('Yes, but make it two')).toBe('update_cart_item');
    expect(editFor('Remove the dosa')).toBe('remove_from_cart');
  });

  it('keeps time and rupee limits distinct', () => {
    expect(requestLimits('less than ₹300').accepts(dish)).toBe(false);
    expect(
      requestLimits('less than 30 minutes').constraints.max,
    ).toBeUndefined();
    expect(requestLimits('less than 22 minutes').accepts(dish)).toBe(false);
    expect(requestLimits('under 300').accepts(dish)).toBe(false);
    expect(requestLimits('within 30 minutes, up to ₹300').accepts(dish)).toBe(
      true,
    );
    expect(requestLimits('in 20 minutes').accepts(dish)).toBe(false);
    expect(requestLimits('under ₹2,000').accepts(dish)).toBe(true);
  });
  it.each([
    ['Actually my budget is now ₹180 including fees', 180],
    ['My new budget is 175, show cheaper options', 175],
    ['Change my budget from ₹350 to ₹180', 180],
    ['I can only spend ₹190 in total', 190],
    ['Something cheaper please, ₹180 including delivery fees', 180],
    ['₹180 all in', 180],
    ['My budget just dropped to Rs. 165', 165],
    ['180 including fees', 180],
    ['₹160 is my budget', 160],
    ['I want 2 total', 349],
    ['Within 30 minutes please', 349],
    ['Keep it under ₹180 including fees', 179],
    ['Budget: ₹1,200', 349],
    ['Within 20 min, my limit is ₹160', 160],
    ['₹286 is expensive, could we do better?', 349],
    ['Make it two', 349],
  ])('keeps the safe total for %s', (text, max) => {
    const previous = requestLimits('Find a dosa under ₹350 without peanuts');
    const revised = requestLimits(text, previous.constraints);
    expect(revised.constraints).toMatchObject({ max, excluded: ['peanut'] });
  });

  it('keeps combined limits through a follow-up when the wording changes', () => {
    const order = requestLimits(
      'Something spicy and vegetarian, ₹300 max, leave out peanuts, soy or dairy, here in half an hour',
    );
    expect(order.constraints).toEqual({
      diet: 'veg',
      max: 300,
      maxEta: 30,
      spicy: true,
      excluded: ['peanut', 'soy', 'dairy'],
    });
    const next = requestLimits('Show more', order.constraints);
    expect(next.accepts(dish)).toBe(true);
    expect(next.accepts({ ...dish, allergens: ['soy'] })).toBe(false);
    expect(next.accepts({ ...dish, price: 301 })).toBe(false);
    expect(
      requestLimits('Jain lunch, keep it below ₹350 and steer clear of gluten')
        .constraints,
    ).toMatchObject({ diet: 'jain', max: 349, excluded: ['gluten'] });
    expect(
      requestLimits('No peanuts, I would like an egg dish').constraints
        .excluded,
    ).toEqual(['peanut']);
  });
  it.each([
    ['Same as yesterday, but nothing with peanuts.', ['peanut']],
    ['Nothing with groundnuts or tree nuts', ['peanut', 'tree_nut']],
    ['Nothing containing milk, eggs or soya', ['dairy', 'egg', 'soy']],
    ['Nothing that contains gluten and shellfish', ['gluten', 'shellfish']],
    ['Nothing with peanuts but eggs are fine', ['peanut']],
    ['Nothing with peanuts, I would like an egg dish', ['peanut']],
    ['Nothing wrong with peanuts', []],
    ['Nothing spicy, eggs are fine', []],
  ] as const)('scopes "nothing" exclusions in %s', (message, expected) => {
    expect(requestLimits(message).constraints.excluded).toEqual(expected);
  });
  it('checks extra dietary exclusions even if the model omits the filter', () => {
    const first = requestLimits('Keep tree nuts out of my lunch');
    expect(first.constraints.excluded).toEqual(['tree_nut']);
    expect(
      requestLimits('Show more', first.constraints).accepts({
        ...dish,
        allergens: ['tree_nut'],
      }),
    ).toBe(false);
    expect(requestLimits('Keep the milk').constraints.excluded).toEqual([]);
    expect(requestLimits('Jain lunch').accepts(dish)).toBe(false);
    expect(
      requestLimits('no groundnuts').accepts({
        ...dish,
        allergens: ['peanut'],
      }),
    ).toBe(false);
    expect(
      requestLimits('a gluten-free snack').accepts({
        ...dish,
        allergens: ['gluten'],
      }),
    ).toBe(false);
    expect(
      requestLimits('without dairy').accepts({ ...dish, allergens: ['dairy'] }),
    ).toBe(false);
  });
});
it('separates negative food requests from restaurant names', () => {
  expect(rejectedDishes('anything but fried rice')).toContain('fried rice');
  expect(rejectedDishes('anything except noodles')).toContain('noodles');
  expect(dishAtVenue('chicken kathi roll dosa cafe')).toEqual({
    dish: 'chicken kathi roll',
    venue: 'Dosa Cafe',
  });
});
