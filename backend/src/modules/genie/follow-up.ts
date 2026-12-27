import { menuOutput } from '../catalogue/contracts.js';
import { cartOutput } from '../ordering/contracts.js';
import type { CallTool } from './checkout.js';
import type { Context } from './conversation.js';
import { numberWords, type requestLimits } from './request.js';
const positions = ['first', 'second', 'third', 'fourth', 'fifth'];
const reference =
  /^(?:the )?(?:it|that|this|first|second|third|fourth|fifth|\d+)(?: one| option| item)?$/;
type Action = {
  kind: 'add' | 'remove' | 'set' | 'swap';
  quantity?: number;
  replacement?: string;
};
export type Question = { action: Action; ids: string[]; source?: string };
type Option = { id: string; name: string };

function select(options: Option[], label: string) {
  const target = label
    .toLowerCase()
    .replace(/^the /, '')
    .replace(/ (?:one|option|item)$/, '');
  const index = /^\d+$/.test(target)
    ? Number(target) - 1
    : positions.indexOf(target);
  if (index >= 0) return options.slice(index, index + 1);
  if (/^(?:it|that|this|one)$/.test(target)) return options;
  const exact = options.filter((o) =>
    [o.id, o.name].some((s) => s.toLowerCase() === target),
  );
  return exact.length
    ? exact
    : options.filter((o) => o.name.toLowerCase().includes(target));
}

// Resolve explicit references in code so an ordinal always means the displayed order.
function parse(
  message: string,
  context: Context,
):
  | { action: Action; label: string; ids?: string[]; source?: string }
  | undefined {
  const text = message
    .toLowerCase()
    .replace(/^(?:yes,? but |can you |could you |please )+/, '')
    .replace(/[.!?]+$/, '')
    .replace(/,? please$/, '')
    .trim();
  if (/^(?:yes|no)$/.test(text)) return;
  const pick =
    /^(?:add|get(?: me)?|order|take|i'll take|i want) (.+?)(?: to (?:my |the )?cart)?$/.exec(
      text,
    );
  if (pick && (reference.test(pick[1]) || /^d\d{4}$/.test(pick[1])))
    return context.question && !/^(?:add|order)\b/.test(text)
      ? { ...context.question, label: pick[1] }
      : { action: { kind: 'add' }, label: pick[1] };
  const change =
    /^(?:make|set|change|update) (.+?) (?:to )?(\d+|one|two|three|four|five|six|seven|eight|nine|ten)$/.exec(
      text,
    );
  if (change)
    return {
      action: {
        kind: 'set',
        quantity: Number(change[2]) || numberWords.indexOf(change[2]),
      },
      label: change[1],
    };
  const swap = /^(?:swap|replace|change) (.+?) (?:for|with|to) (.+)$/.exec(
    text,
  );
  if (swap)
    return { action: { kind: 'swap', replacement: swap[2] }, label: swap[1] };
  if (/^(?:something |make it )?(?:less spicy|milder)(?: instead)?$/.test(text))
    return { action: { kind: 'swap', replacement: 'less spicy' }, label: 'it' };
  const remove = /^(?:remove|delete) (.+?)(?: from (?:my |the )?cart)?$/.exec(
    text,
  );
  if (remove) return { action: { kind: 'remove' }, label: remove[1] };
  if (
    context.question &&
    (!context.question.source ||
      context.question.ids.length > 1 ||
      reference.test(text) ||
      context.choices.some((d) => d.name.toLowerCase() === text)) &&
    !/^(?:find|show|view|cart|search|order|add|get|swap|remove|make)\b/.test(
      text,
    )
  )
    return { ...context.question, label: text };
  // A number answers an outstanding question first. Otherwise it selects
  // from the displayed list, never from a fresh model ranking.
  const selection = text.replace(/^yes,? /, '').replace(/^option /, '');
  if (reference.test(selection) && !/^(?:this|that|it)$/.test(selection))
    return { action: { kind: 'add' }, label: selection };
}

type FollowUp =
  | {
      tool: 'add_to_cart' | 'update_cart_item' | 'remove_from_cart';
      args: Record<string, unknown>;
    }
  | { status: string; reply: string };

export async function followUp(
  message: string,
  context: Context,
  limits: ReturnType<typeof requestLimits>,
  call: CallTool,
  hinglish = false,
): Promise<FollowUp | undefined> {
  const intent = parse(message, context);
  delete context.question;
  if (!intent) return;
  const { action, label, ids, source } = intent;
  const ask = (reply: string) => ({ status: 'CLARIFY', reply });
  const unavailable = () => ({
    status: 'UNAVAILABLE',
    reply:
      'I couldn’t find an eligible match. Your cart is unchanged. Which other dish would you like?',
  });
  const clarify = (options: Option[], source?: string) => {
    context.question = { action, ids: options.map((o) => o.id), source };
    return ask(
      (hinglish
        ? 'Kaunsi dish ki baat kar rahe hain? '
        : 'Which dish do you mean? ') +
        options.map((o, i) => `${i + 1}. ${o.name} (${o.id})`).join(', '),
    );
  };
  if (action.kind === 'add' && !context.choices.length)
    return ask(
      hinglish
        ? 'Abhi koi option nahi hai. Kaunsi dish dikhaun?'
        : 'There are no current suggestions. Which dish should I look for?',
    );
  const current = await call('view_cart');
  if (!current)
    return { status: 'BLOCKED', reply: 'I couldn’t load your cart.' };
  const cart = cartOutput.parse(current);
  const budget = Math.min(cart.budget, limits.constraints.max ?? Infinity);
  const lines = cart.items.map((i) => ({ ...i, id: i.dish_id }));
  const options = action.kind === 'add' ? context.choices : lines;
  if (!options.length)
    return ask(
      hinglish
        ? 'Cart khaali hai. Kaunsi dish add karni hai?'
        : 'Which dish would you like to add to your empty cart?',
    );
  if (ids && !source && ids.some((id) => !options.some((o) => o.id === id)))
    return ask('The options changed. Which dish do you mean?');
  const candidates =
    ids && !source ? options.filter((o) => ids.includes(o.id)) : options;
  const matches = source
    ? lines.filter((o) => o.id === source)
    : select(candidates, label);
  if (/^d\d{4}$/i.test(label) && !matches.length)
    return ask(
      'That dish is no longer listed. Please check the latest options.',
    );
  if (matches.length !== 1)
    return source
      ? unavailable()
      : clarify(matches.length ? matches : candidates);
  const dish_id = matches[0].id;
  if (action.kind === 'remove')
    return { tool: 'remove_from_cart', args: { dish_id } };
  if (action.kind === 'set') {
    if (!action.quantity || action.quantity < 1 || action.quantity > 99)
      return ask('How many would you like, from 1 to 99?');
    if (
      lines.find((item) => item.id === dish_id)?.quantity === action.quantity &&
      limits.fits(cart)
    )
      return { status: 'UNCHANGED', reply: 'Quantity is already correct.' };
    if (hinglish) {
      const line = lines.find((item) => item.id === dish_id)!;
      const total =
        cart.total - line.subtotal + action.quantity * line.unit_price;
      if (total > budget)
        return {
          status: 'BLOCKED',
          reply: `Total ₹${total} ho jayega, jo ₹${budget} ke budget se zyada hai. Quantity nahi badli.`,
        };
    }
    return {
      tool: 'update_cart_item',
      args: { dish_id, quantity: action.quantity },
    };
  }
  const adding = action.kind === 'add';
  const choice = adding
    ? context.choices.find((c) => c.id === dish_id)
    : undefined;
  const restaurant_id = adding ? choice?.restaurant_id : cart.restaurant_id;
  if (adding && cart.items.length && restaurant_id !== cart.restaurant_id)
    return ask(
      `Your cart is at ${cart.restaurant_name}. I won’t switch restaurants without asking. Would you like to replace an item in your current cart?`,
    );
  const result = await call('get_menu', { restaurant_id });
  if (!result) return unavailable();
  const restaurant = menuOutput.parse(result).restaurant;
  const eligible = restaurant.dishes.filter((d) =>
    limits.accepts({
      ...d,
      restaurant_id: restaurant.id,
      restaurant_name: restaurant.name,
    }),
  );
  if (adding) {
    const selected = eligible.find((d) => d.id === dish_id);
    if (!selected) return unavailable();
    const quantity = choice?.quantity ?? 1;
    if (cart.items.length) {
      const remaining = Math.max(0, budget - cart.total);
      if (cart.total + quantity * selected.price > budget) {
        context.offerReplacement = true;
        return ask(
          `Your cart totals ₹${cart.total}, leaving ₹${remaining} under your ₹${budget} limit. Adding ${quantity} × ${selected.name} would exceed it. Would you like to replace an item instead?`,
        );
      }
    }
    return { tool: 'add_to_cart', args: { dish_id, restaurant_id, quantity } };
  }
  const line = lines.find((i) => i.id === dish_id)!;
  const replacements = eligible.filter(
    (d) =>
      d.id !== dish_id &&
      cart.total - line.subtotal + line.quantity * d.price <= budget,
  );
  const replacement = action.replacement ?? '';
  const milder = /^(?:something )?(?:less spicy|milder)$/.test(replacement);
  let choices;
  if (source && ids) {
    const original = ids.flatMap((id) =>
      replacements.filter((d) => d.id === id),
    );
    if (original.length !== ids.length) return unavailable();
    choices = select(original, label);
  } else if (milder) {
    choices = replacements
      .filter((d) => d.spice_level < line.spice_level)
      .slice(0, 1);
  } else if (reference.test(replacement)) {
    // Resolve the position before filtering so a missing dish cannot shift the selection.
    const displayed = select(context.choices, replacement);
    choices = displayed.flatMap((o) =>
      replacements.filter((d) => d.id === o.id),
    );
    if (choices.length !== displayed.length) return unavailable();
  } else {
    choices = select(replacements, replacement);
  }
  if (!choices.length) return unavailable();
  if (choices.length > 1) return clarify(choices.slice(0, 5), dish_id);
  return {
    tool: 'update_cart_item',
    args: { dish_id, replacement_dish_id: choices[0].id },
  };
}
