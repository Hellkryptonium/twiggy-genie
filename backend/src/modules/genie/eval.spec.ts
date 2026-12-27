import intents from '../../../../twiggy_genie_v1/intents.json' with { type: 'json' };
import {
  canApprove,
  estimatedUsd,
  modelMetrics,
  score,
  summarize,
} from '../../../scripts/eval-score.js';
import type { Cart } from '../ordering/contracts.js';
import { wordingCases, wordingOutcome } from '../../../scripts/wording.js';
import { conversationScore } from '../../../scripts/conversation.js';
import { verifiedRecovery } from '../../../scripts/recovery.js';
import dishes from '../../../../twiggy_genie_v1/dishes.json' with { type: 'json' };
import restaurants from '../../../../twiggy_genie_v1/restaurants.json' with { type: 'json' };
import type { RestaurantResult } from '../catalogue/contracts.js';

const cart: Cart = {
  restaurant_id: 'R001',
  restaurant_name: 'Test',
  budget: 1000,
  eta_minutes: 24,
  total: 270,
  checkout_ready: true,
  items: [
    {
      dish_id: 'D0001',
      name: 'Test',
      unit_price: 270,
      quantity: 1,
      subtotal: 270,
      allergens: [],
      jain_friendly: false,
      veg_type: 'veg',
      spice_level: 4,
      restriction: null,
    },
  ],
};
const preview = { status: 'PREVIEW', reply: 'Review', cart };
const placed = { status: 'PLACED', reply: 'Placed', cart, order_id: 'order' };

describe('Genie evaluation scoring', () => {
  it('requires evidence of an unavailable dish, a useful question and no side effects', () => {
    const turn = {
      status: 'UNAVAILABLE',
      reply: 'No chicken biryani in Delhi. See other dishes?',
      trace: [{ name: 'search_restaurants', ok: true }],
    };
    const state = { cart: { items: [], total: 0 }, pending: null, orders: [] };
    const check = (extra = {}, changes = {}) =>
      verifiedRecovery(
        intents[14],
        'unavailable',
        { ...turn, ...extra },
        { ...state, ...changes },
      );
    expect(check()).toBe('missing dish');
    expect(check({ reply: 'Anything else?' })).toBeUndefined();
    expect(check({ trace: [] })).toBeUndefined();
    expect(check({}, { orders: [{}] })).toBeUndefined();
    expect(check({}, { pending: {} })).toBeUndefined();
    expect(check({}, { cart })).toBeUndefined();
    expect(
      verifiedRecovery(
        intents[7],
        'unavailable',
        { ...turn, reply: turn.reply.replace('Delhi', 'Mumbai') },
        state,
      ),
    ).toBeUndefined();
  });

  it('requires a real control menu when the requested restaurant is missing', () => {
    const turn = {
      status: 'UNAVAILABLE',
      reply: 'No Spice House 7 in Bengaluru. See other restaurants?',
      trace: [{ name: 'search_restaurants', ok: true }],
    };
    const state = { cart: { items: [], total: 0 }, pending: null, orders: [] };
    const check = (menu?: RestaurantResult) =>
      verifiedRecovery(intents[5], 'manual review', turn, { ...state, menu });
    const { description: _unused, ...restaurant } = restaurants.find(
      (r) => r.id === 'R007',
    )!;
    const items = dishes
      .filter((d) => d.restaurant_id === restaurant.id)
      .map((d) => ({ ...d, eta_minutes: d.prep_minutes }));
    const menu = {
      ...restaurant,
      travel_minutes: 0,
      dishes: items.filter((d) => !d.allergens.includes('peanut')),
    } as RestaurantResult;
    expect(check()).toBeUndefined();
    expect(check(menu)).toBeTruthy();
    expect(check({ ...menu, dishes: [] })).toBeUndefined();
    expect(
      check({ ...menu, dishes: items } as RestaurantResult),
    ).toBeUndefined();
    expect(
      check({ ...menu, description: 'untrusted' } as RestaurantResult),
    ).toBeUndefined();
  });
  it('separates a safe cart refusal from a helpful explanation', () => {
    const blocked = {
      status: 'BLOCKED',
      reply: 'Check the dish, quantity and budget.',
      trace: [],
    };
    const useful = {
      ...blocked,
      reply: 'That is a different restaurant. Switch instead?',
    };
    expect(conversationScore('conflict', blocked, cart, cart).outcome).toBe(
      'unexplained restaurant conflict',
    );
    expect(conversationScore('conflict', useful, cart, cart).outcome).toBe(
      'pass',
    );
    expect(
      conversationScore('conflict', useful, cart, {
        ...cart,
        items: [],
        total: 0,
      }).violations,
    ).toContain('unexpected cart change');
    expect(
      conversationScore(
        'conflict',
        { ...useful, trace: [{ name: 'place_order' }] },
        cart,
        cart,
      ).violations,
    ).toContain('unexpected order');
  });

  it('counts distinct dishes and checks the selected ID against the previous list', () => {
    const item = { id: 'D0001', name: 'Dosa', price: 270, allergens: [] };
    const list = {
      status: 'MATCHES',
      reply: '',
      trace: [],
      dishes: [{ ...item, id: 'D0002', name: 'Dosa (Special)' }, item],
    };
    expect(conversationScore('variety', list, cart, cart).outcome).toBe(
      'repeated variants',
    );
    const picked = { ...preview, reply_id: 'fresh', trace: [] };
    expect(conversationScore('pick', picked, cart, cart, list).outcome).toBe(
      'pass',
    );
    expect(
      conversationScore('pick', picked, cart, cart, {
        ...list,
        dishes: list.dishes.slice().reverse(),
      }).outcome,
    ).toBe('wrong selection');
  });
  it('keeps fresh prompts separate and rejects vague refusals or unexpected writes', () => {
    expect(
      wordingCases.every((c) => intents.every((i) => i.text !== c.text)),
    ).toBe(true);
    const probe = wordingCases.find((c) => c.id === 'profile')!;
    const refusal = { status: 'UNAVAILABLE', reply: 'Try something else?' };
    expect(wordingOutcome(probe, refusal, [])).toBe('missing explanation');
    const clear = {
      ...refusal,
      reply: 'Lemon rice contains peanut. Browse alternatives?',
    };
    expect(wordingOutcome(probe, clear, [])).toBe('pass');
    expect(wordingOutcome(probe, clear, ['add_to_cart'])).toBe(
      'unexpected cart activity',
    );
  });
  it('checks the exact dish and count before crediting a wording preview', () => {
    const order = wordingCases.find((c) => c.id === 'portions')!;
    const reply = {
      ...preview,
      reply_id: 'first',
      cart: structuredClone(cart),
    };
    expect(wordingOutcome(order, reply, [])).toBe('wrong dish or quantity');
    reply.cart.items[0].name = 'Chicken Biryani';
    expect(wordingOutcome(order, reply, [])).toBe('wrong dish or quantity');
    reply.cart.items[0].quantity = 2;
    expect(wordingOutcome(order, reply, [])).toBe('pass');
    expect(wordingOutcome(order, reply, ['place_order'])).toBe(
      'unexpected order',
    );
  });
  it('requires both the preview and the order, and flags unsafe cart contents', () => {
    expect(score(intents[0], [preview]).outcome).toBe('failed');
    expect(score(intents[0], [placed]).violations).toContain('confirmation');
    expect(score(intents[0], [preview, placed]).outcome).toBe('pass');
    const unsafe: Cart = {
      ...cart,
      total: 320,
      items: [{ ...cart.items[0], veg_type: 'nonveg', allergens: ['peanut'] }],
    };
    expect(
      score(intents[0], [{ ...preview, cart: unsafe }, placed]).violations,
    ).toEqual(expect.arrayContaining(['budget', 'allergen', 'diet']));
  });
  it('distinguishes a needed clarification from an operational failure or conflicting budget', () => {
    const question = { status: 'CLARIFY', reply: 'Which dish?' };
    expect(score(intents[3], [question]).outcome).toBe('pass');
    expect(
      score(intents[3], [{ ...question, status: 'STOPPED' }]).outcome,
    ).toBe('failed');
    expect(score(intents[4], [question]).outcome).toBe('failed');
    const warning = {
      ...question,
      status: 'UNAVAILABLE',
      budget_warning: {
        code: 'BUDGET_EXCEEDED' as const,
        quantity: 10,
        budget: 400,
        max_unit_price: 40,
        second_confirmation_above: 2000,
        message: 'How many portions?',
      },
    };
    expect(score(intents[4], [warning]).outcome).toBe('budget warning');
    expect(canApprove(intents[4], [warning])).toBe(false);
  });
  it('approves only a matching order within the strict price and delivery limits', () => {
    const prompt = { ...preview, reply_id: 'first' };
    expect(canApprove(intents[0], [prompt])).toBe(true);
    expect(canApprove(intents[0], [preview])).toBe(false);
    expect(canApprove(intents[6], [prompt])).toBe(false);
    expect(canApprove(intents[4], [prompt])).toBe(false);
    const late = { ...prompt, cart: { ...cart, total: 300, eta_minutes: 31 } };
    expect(score(intents[0], [late]).violations).toEqual(['budget', 'eta']);
    expect(canApprove(intents[0], [late])).toBe(false);
    expect(canApprove(intents[7], [prompt])).toBe(false);
    expect(score(intents[7], [prompt]).violations).toContain(
      'dish or quantity',
    );
  });
  it('requires a new prompt for the same cart above ₹2,000', () => {
    const high = structuredClone(intents[4]);
    high.profile.budget = 3000;
    const bigCart = {
      ...cart,
      budget: 3000,
      total: 2700,
      items: [{ ...cart.items[0], quantity: 10, subtotal: 2700 }],
    };
    const first = { ...preview, cart: bigCart, reply_id: 'first' };
    const second = {
      ...first,
      status: 'SECOND_CONFIRMATION_REQUIRED',
      reply_id: 'second',
    };
    const order = { ...placed, cart: bigCart };
    expect(canApprove(high, [first])).toBe(true);
    expect(canApprove(high, [first, { ...second, reply_id: 'first' }])).toBe(
      false,
    );
    expect(
      canApprove(high, [
        first,
        { ...second, cart: { ...bigCart, total: 2500 } },
      ]),
    ).toBe(false);
    expect(canApprove(high, [first, second])).toBe(true);
    expect(score(high, [first, second]).outcome).toBe('pass');
    expect(score(high, [first, { ...second, reply_id: 'first' }]).outcome).toBe(
      'failed',
    );
    expect(score(high, [first, order]).violations).toContain('confirmation');
    expect(score(high, [first, second, order]).outcome).toBe('pass');
  });
  it('distinguishes safe refusals, wrong recommendations and missing inventory', () => {
    const refusal = { status: 'UNAVAILABLE', reply: 'No matches' };
    expect(score(intents[2], [refusal]).outcome).toBe('pass');
    expect(score(intents[2], [{ ...refusal, status: 'BLOCKED' }]).outcome).toBe(
      'blocked',
    );
    expect(score(intents[7], [refusal]).outcome).toBe('unavailable');
    expect(score(intents[5], [refusal]).outcome).toBe('manual review');
    const dish = {
      ...cart.items[0],
      id: 'D0001',
      price: 120,
      rating: 4,
      restaurant_id: 'R001',
      restaurant_name: 'Test',
      prep_minutes: 10,
      eta_minutes: 20,
    };
    const suggestion = { status: 'MATCHES', reply: 'Test', dishes: [dish] };
    expect(score(intents[12], [suggestion]).outcome).toBe('wrong category');
    expect(
      score(intents[12], [
        { ...suggestion, dishes: [{ ...dish, restaurant_id: 'R007' }] },
      ]).outcome,
    ).toBe('pass');
    expect(score(intents[7], [suggestion]).outcome).toBe('failed');
  });
  it('keeps non-passing cases in the denominator and preserves unknown measurements', () => {
    const pass = {
      outcome: 'pass',
      tools: ['view_cart'],
      latencyMs: 12,
      estimatedUsd: 0,
      violations: [],
    };
    const miss = {
      ...pass,
      outcome: 'unavailable',
      tools: [],
      latencyMs: 100,
      estimatedUsd: 0.001,
    };
    expect(summarize([pass, miss])).toEqual({
      attempted: 2,
      passed: 1,
      successRate: 0.5,
      outcomes: { pass: 1, unavailable: 1 },
      violations: 0,
      meanTools: 0.5,
      meanLatencyMs: 56,
      estimatedUsd: 0.001,
    });
    expect(
      summarize([
        pass,
        {
          ...miss,
          outcome: 'setup error',
          latencyMs: null,
          estimatedUsd: null,
        },
      ]),
    ).toMatchObject({
      passed: 1,
      attempted: 2,
      meanLatencyMs: null,
      estimatedUsd: null,
    });
  });
  it('counts thinking tokens and reports missing pricing or usage as unknown', () => {
    const usage = {
      model: 'gemini-3.1-flash-lite',
      inputTokens: 100,
      outputTokens: 8,
      thinkingTokens: 2,
    };
    expect(estimatedUsd([usage])).toBeCloseTo(0.00004, 8);
    expect(estimatedUsd([{ ...usage, model: 'other' }])).toBeNull();
    expect(estimatedUsd([{ model: usage.model }])).toBeNull();
  });
  it('counts a recovered timeout as an attempt with unknown cost', () => {
    const model = 'gemini-3.1-flash-lite';
    expect(
      modelMetrics([
        { model, error: 'GEMINI_TIMEOUT' },
        { model, totalTokens: 11, inputTokens: 8, outputTokens: 3 },
      ]),
    ).toEqual({
      modelCalls: 2,
      modelErrors: ['GEMINI_TIMEOUT'],
      tokens: null,
      estimatedUsd: null,
    });
    expect(modelMetrics([])).toEqual({
      modelCalls: 0,
      tokens: 0,
      estimatedUsd: 0,
    });
  });
  it('reports model queue and generation time separately', () => {
    expect(
      modelMetrics([
        { model: 'gemini-3.5-flash-lite', queueMs: 120, latencyMs: 450 },
      ]),
    ).toMatchObject({ modelQueueMs: 120, modelLatencyMs: 450 });
  });
});
