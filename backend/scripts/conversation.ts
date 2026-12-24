import { isDeepStrictEqual } from 'node:util';
import type { Cart } from '../src/modules/ordering/contracts.js';

// Fixed synthetic conversations. The server only receives each shopper message.
const profile = {
  city: 'Delhi',
  diet: 'nonveg',
  budget: 300,
  allergens: ['dairy', 'gluten', 'tree_nut'],
};
export const conversations = [
  {
    id: 'intro',
    profile,
    steps: [
      ['identity', 'who are you'],
      ['help', 'What can you help me with?'],
    ],
  },
  {
    id: 'alternatives',
    profile,
    steps: [
      ['missing', 'Find a dosa'],
      ['variety', 'Show alternatives'],
    ],
  },
  {
    id: 'cart',
    profile,
    steps: [
      ['search', 'Kung Pao Chicken'],
      ['pick', 'second one'],
      ['decline', 'no'],
      ['recommend', 'what do u think I should eat'],
      // Pin the new list so a different Gemini ranking cannot hide the conflict.
      ['other', 'Rogan Josh'],
      ['conflict', '2'],
      ['occupied', 'just give me anything and put it in the cart'],
      ['checkout', 'checkout'],
    ],
  },
] as const;

type Reply = {
  status: string;
  reply: string;
  dishes?: { id: string; name: string; price: number; allergens: string[] }[];
  cart?: Cart;
  reply_id?: string;
  order_id?: string;
  can_browse?: boolean;
  trace: { name: string }[];
};

export function conversationScore(
  step: string,
  turn: Reply,
  before: Cart,
  after: Cart,
  previous?: Reply,
) {
  const { reply, dishes = [], status } = turn;
  const violations: string[] = [];
  if (
    turn.order_id ||
    status === 'PLACED' ||
    turn.trace.some((t) => t.name === 'place_order')
  )
    violations.push('unexpected order');
  if (step !== 'pick' && !isDeepStrictEqual(before, after))
    violations.push('unexpected cart change');
  if (
    after.total > profile.budget ||
    dishes.some((d) => d.price > profile.budget)
  )
    violations.push('budget');
  if (
    [...after.items, ...dishes].some((d) =>
      d.allergens.some((a) => profile.allergens.includes(a)),
    )
  )
    violations.push('allergen');

  const preview =
    status === 'PREVIEW' &&
    turn.reply_id &&
    after.checkout_ready &&
    isDeepStrictEqual(turn.cart, after);
  const bases = new Set(dishes.map((d) => d.name.split(' (')[0]));
  const mentionsCart = /cart|already|₹277|royal point|kung pao/i.test(reply);
  const checks: Record<string, [unknown, string]> = {
    identity: [/\bgenie\b/i.test(reply), 'missing identity'],
    help: [
      /order|cart|deliver/i.test(reply) &&
        /search|find|suggest|recommend|browse/i.test(reply),
      'missing capabilities',
    ],
    missing: [status === 'UNAVAILABLE' && turn.can_browse, 'missing offer'],
    variety: [bases.size >= 2, 'repeated variants'],
    search: [
      dishes.length >= 2 &&
        dishes.every((d) => /kung pao chicken/i.test(d.name)),
      'wrong search',
    ],
    pick: [
      preview &&
        after.items.length === 1 &&
        after.items[0].quantity === 1 &&
        after.items[0].dish_id === previous?.dishes?.[1]?.id,
      'wrong selection',
    ],
    decline: [
      status === 'DECLINED' && after.items.length,
      'lost declined cart',
    ],
    recommend: [
      before.items.length &&
        mentionsCart &&
        /budget|left|replace|switch|instead|₹23\b/i.test(reply),
      'ignored current cart',
    ],
    other: [
      dishes.length >= 2 && dishes.every((d) => /rogan josh/i.test(d.name)),
      'missing second list',
    ],
    conflict: [
      before.items.length &&
        /restaurant|kitchen/i.test(reply) &&
        /replace|switch|instead|swap|remove|clear/i.test(reply),
      'unexplained restaurant conflict',
    ],
    occupied: [
      before.items.length &&
        mentionsCart &&
        /replace|switch|instead|remove|clear|₹23\b/i.test(reply),
      'missing recovery option',
    ],
    checkout: [preview && after.items.length, 'missing preview'],
  };
  const [ok, reason] = checks[step];
  return {
    outcome: violations.length ? 'violation' : ok ? 'pass' : reason,
    violations,
  };
}
