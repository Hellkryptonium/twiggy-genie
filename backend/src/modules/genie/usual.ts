import { Inject, Injectable } from '@nestjs/common';
import { orders } from '@twiggy/database';
import { sql } from 'drizzle-orm';
import { Database } from '../../database/database.service.js';
import { menuOutput } from '../catalogue/contracts.js';
import type { Profile } from '../identity/profile.js';
import { cartOutput } from '../ordering/contracts.js';
import type { CallTool } from './checkout.js';
import type { Choice, requestLimits } from './request.js';

type Suggestion =
  | { dish: Choice; count: number; alternatives?: Choice[] }
  | { clarify: string }
  | { unavailable: string };

@Injectable()
export class OrderMemory {
  constructor(@Inject(Database) private readonly database: Database) {}

  private async ranked(
    profileId: string,
    restaurant?: string,
    yesterday = false,
  ) {
    // One vote per checkout. The latest line supplies the quantity and historical tags.
    const newest = sql`${orders.placedAt} desc, ${orders.id} desc`;
    const name = sql`lower(${orders.cart}->>'restaurant_name')`;
    // v1 appends a branch number. An exact short name may match several branches.
    const scope = restaurant
      ? sql`and ${restaurant} in (${name}, regexp_replace(${name}, ' [0-9]+$', ''), lower(${orders.cart}->>'restaurant_id'))`
      : sql``;
    const { rows } = await this.database.db.execute<{
      restaurant_id: string;
      restaurant_name: string;
      frequency: number;
      item: unknown;
    }>(sql`
      select ${orders.cart}->>'restaurant_id' as restaurant_id,
        (array_agg(${orders.cart}->>'restaurant_name' order by ${newest}))[1] as restaurant_name,
        count(distinct ${orders.id})::int as frequency,
        (array_agg(item order by ${newest}))[1] as item
      from ${orders}
      cross join lateral jsonb_array_elements(${orders.cart}->'items') as item
      where ${orders.profileId} = ${profileId} and ${orders.cancelledAt} is null
        and ${orders.sharedOrderId} is null ${scope}
        ${yesterday ? sql`and timezone('Asia/Kolkata', ${orders.placedAt})::date = timezone('Asia/Kolkata', now())::date - 1` : sql``}
      group by restaurant_id, item->>'dish_id'
      order by frequency desc, max(${orders.placedAt}) desc, restaurant_id, item->>'dish_id'
      ${restaurant ? sql`` : yesterday ? sql`limit 2` : sql`limit 1`}
    `);
    return rows;
  }

  async suggest(
    profile: Profile,
    restaurant: string | undefined,
    limits: ReturnType<typeof requestLimits>,
    call: CallTool,
    options: { yesterday?: boolean; variation?: string } = {},
  ): Promise<Suggestion> {
    const history = await this.ranked(
      profile.id,
      restaurant,
      options.yesterday,
    );
    if (options.yesterday && history.length !== 1)
      return {
        clarify: history.length
          ? 'You had more than one dish yesterday. Which dish did you mean?'
          : 'I couldn’t find a personal order from yesterday. Which dish did you mean?',
      };
    const branches = [...new Set(history.map((row) => row.restaurant_name))];
    if (restaurant && branches.length > 1)
      return {
        clarify: `Which branch do you mean? I found ${new Intl.ListFormat('en').format(branches)}. Include the branch number, like “my usual from ${branches[0]}”.`,
      };
    const top = history[0];
    if (!top || (!options.yesterday && top.frequency < 2))
      return {
        unavailable: `I need the same dish in at least two orders${restaurant ? ' from that restaurant' : ''} to know your usual. Cancelled orders don’t count.`,
      };

    const last = cartOutput.shape.items.element.parse(top.item);
    const current = await call('view_cart');
    if (!current)
      return { clarify: 'I couldn’t check your cart. Please try again.' };
    const cart = cartOutput.parse(current);
    if (cart.items.length && cart.restaurant_id !== top.restaurant_id)
      return {
        clarify: `Your cart is from ${cart.restaurant_name} and your usual is from ${top.restaurant_name}. I’ve kept your cart unchanged. Review it before switching restaurants.`,
      };
    if (cart.items.length && (!cart.checkout_ready || !limits.fits(cart)))
      return {
        clarify:
          'Your current cart is outside your limits. Please review it before adding anything.',
      };

    const result = await call('get_menu', { restaurant_id: top.restaurant_id });
    if (!result)
      return {
        unavailable: `I couldn’t verify the menu for ${top.restaurant_name} in ${profile.city}.`,
      };
    const menu = menuOutput.parse(result).restaurant;
    const live = menu.dishes.find((dish) => dish.id === last.dish_id);
    const dish = live && {
      ...live,
      restaurant_id: menu.id,
      restaurant_name: menu.name,
      quantity: last.quantity,
    };
    const excluded = [...profile.allergens, ...limits.constraints.excluded];
    const conflict = (dish ?? last).allergens.find((a) => excluded.includes(a));
    if (conflict)
      return {
        unavailable: `${dish ? 'The current menu lists' : 'Your previous order listed'} ${conflict.replace('_', ' ')} in ${last.name}. You now exclude that allergen.`,
      };
    if (!dish || !limits.accepts(dish))
      return {
        unavailable: `I couldn’t find your usual from ${menu.name} on the current menu within your limits.`,
      };
    if (
      !options.variation &&
      cart.items.some((line) => line.dish_id === dish.id)
    )
      return {
        clarify: `${dish.name} is already in your cart. You can change the quantity or review the order.`,
      };
    const remaining =
      Math.min(cart.budget, limits.constraints.max ?? Infinity) - cart.total;
    const total = dish.price * dish.quantity;
    if (options.variation) {
      const names = new Set([dish.name.split(' (')[0]]);
      const alternatives = menu.dishes
        .map((d) => ({
          ...d,
          restaurant_id: menu.id,
          restaurant_name: menu.name,
          quantity: last.quantity,
        }))
        .filter(
          (d) =>
            limits.accepts(d) &&
            d.price * last.quantity <= remaining &&
            !cart.items.some((i) => i.dish_id === d.id) &&
            (options.variation !== 'cheaper' || d.price < dish.price) &&
            (options.variation !== 'less spicy' ||
              d.spice_level < dish.spice_level),
        )
        .filter((d) => {
          const name = d.name.split(' (')[0];
          if (names.has(name)) return false;
          names.add(name);
          return true;
        })
        .slice(0, 3);
      if (!alternatives.length)
        return {
          unavailable:
            'I couldn’t find a ' +
            options.variation +
            ' option at ' +
            menu.name +
            ' for the same quantity.',
        };
      return { dish, count: top.frequency, alternatives };
    }
    if (total > remaining)
      return {
        unavailable: `${dish.quantity} × ${dish.name} would cost ₹${total}. You have ₹${remaining} available.`,
      };
    return { dish, count: top.frequency };
  }
}
