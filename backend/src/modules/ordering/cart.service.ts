import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  cartItems,
  confirmations,
  dishes,
  profiles,
  restaurants,
} from '@twiggy/database';
import { eq, inArray } from 'drizzle-orm';
import { Database } from '../../database/database.service.js';
import { publicProfile } from '../identity/identity.service.js';
import type { Profile } from '../identity/profile.js';
import {
  dishRestriction,
  HIGH_VALUE,
  travelMinutes,
} from '../catalogue/policy.js';
import type { Cart, Edit } from './contracts.js';
import { applyLimits, tighten, type CartLimits } from './cart-limits.js';

export type Transaction = Parameters<
  Parameters<Database['db']['transaction']>[0]
>[0];

export function priceItem(
  profile: Profile,
  restaurant: Parameters<typeof dishRestriction>[1],
  dish: typeof dishes.$inferSelect,
  quantity: number,
): Cart['items'][number] {
  return {
    dish_id: dish.id,
    name: dish.name,
    quantity,
    unit_price: dish.price,
    subtotal: dish.price * quantity,
    veg_type: dish.veg_type,
    jain_friendly: dish.jain_friendly,
    allergens: dish.allergens,
    spice_level: dish.spice_level,
    restriction: dishRestriction(profile, restaurant, dish),
  };
}

function applyEdit(lines: Map<string, number>, edit: Edit) {
  const current = lines.get(edit.dish_id) ?? 0;
  if (edit.action !== 'add' && !current)
    throw new NotFoundException('Dish is not in your cart');
  if (edit.action === 'remove') {
    lines.delete(edit.dish_id);
    return;
  }
  if (edit.action === 'add') {
    lines.set(edit.dish_id, current + (edit.quantity ?? 1));
  } else {
    if (!edit.quantity && !edit.replacement_dish_id)
      throw new BadRequestException('Supply quantity or replacement_dish_id');
    const target = edit.replacement_dish_id ?? edit.dish_id;
    lines.delete(edit.dish_id);
    lines.set(target, (lines.get(target) ?? 0) + (edit.quantity ?? current));
  }
  if ([...lines.values()].some((q) => q > 99))
    throw new ConflictException('Maximum quantity is 99 per dish');
}

export function requireReady(cart: Cart) {
  if (!cart.items.length) throw new ConflictException('Cart is empty');
  const blocked = cart.items.find((i) => i.restriction);
  if (blocked)
    throw new ConflictException(`${blocked.dish_id}: ${blocked.restriction}`);
  if (cart.total > cart.budget)
    throw new ConflictException(
      `Cart total ₹${cart.total} exceeds your budget of ₹${cart.budget}. Reduce the quantity or review your budget.` +
        (cart.total > HIGH_VALUE
          ? ' Orders above ₹2,000 also require a second approval.'
          : ''),
    );
}

@Injectable()
export class CartService {
  constructor(@Inject(Database) private readonly database: Database) {}

  view(id: string) {
    return this.withCart(id, async (_tx, _profile, cart) => cart);
  }

  edit(
    id: string,
    edit: Edit,
    fitsRequest?: (cart: Cart) => boolean,
    limits?: CartLimits,
  ) {
    return this.withCart(
      id,
      async (tx, profile, cart) => {
        if (
          edit.action === 'add' &&
          edit.restaurant_id &&
          cart.restaurant_id !== edit.restaurant_id
        )
          throw new ConflictException(
            'Dish does not belong to the selected restaurant',
          );
        // Removal must still work after a profile change or restaurant closure.
        if (edit.action !== 'remove') {
          requireReady(cart);
          if (fitsRequest && !fitsRequest(cart))
            throw new ConflictException('Cart conflicts with this request');
        }
        await this.clear(tx, profile.id, !cart.items.length);
        if (cart.items.length)
          await tx.insert(cartItems).values(
            cart.items.map((i) => ({
              profileId: id,
              dishId: i.dish_id,
              quantity: i.quantity,
            })),
          );
        return cart;
      },
      edit,
      limits,
    );
  }

  async clear(tx: Transaction, id: string, resetLimits = true) {
    if (resetLimits)
      await tx
        .update(profiles)
        .set({ cartLimits: null })
        .where(eq(profiles.id, id));
    await tx.delete(confirmations).where(eq(confirmations.profileId, id));
    await tx.delete(cartItems).where(eq(cartItems.profileId, id));
  }

  // The profile row exists even for an empty cart. Every cart writer locks it first.
  withCart<T>(
    id: string,
    run: (tx: Transaction, profile: Profile, cart: Cart) => Promise<T>,
    edit?: Edit,
    limits?: CartLimits,
  ) {
    return this.database.db.transaction(async (tx) => {
      const [owner] = await tx
        .select()
        .from(profiles)
        .where(eq(profiles.id, id))
        .for('update');
      const profile = publicProfile(owner);
      const existing = await tx
        .select()
        .from(cartItems)
        .where(eq(cartItems.profileId, id));
      const lines = new Map(existing.map((i) => [i.dishId, i.quantity]));
      if (edit) applyEdit(lines, edit);
      const cart = await this.price(tx, profile, lines);
      const active = tighten(owner.cartLimits, limits ?? {});
      if (lines.size) applyLimits(cart, active);
      // This write rolls back with a rejected edit or preview under the same lock.
      if (limits && Object.keys(limits).length && lines.size)
        await tx
          .update(profiles)
          .set({ cartLimits: active })
          .where(eq(profiles.id, id));
      return run(tx, profile, cart);
    });
  }

  private async price(
    tx: Transaction,
    profile: Profile,
    lines: Map<string, number>,
  ): Promise<Cart> {
    const cart: Cart = {
      restaurant_id: null,
      restaurant_name: null,
      items: [],
      budget: profile.budget,
      total: 0,
      eta_minutes: 0,
      checkout_ready: false,
    };
    if (!lines.size) return cart;
    const rows = await tx
      .select({
        dish: dishes,
        restaurant: {
          id: restaurants.id,
          city: restaurants.city,
          name: restaurants.name,
          is_open: restaurants.is_open,
          lat: restaurants.lat,
          lng: restaurants.lng,
        },
      })
      .from(dishes)
      .innerJoin(restaurants, eq(dishes.restaurant_id, restaurants.id))
      .where(inArray(dishes.id, [...lines.keys()]))
      .orderBy(dishes.id)
      .for('share');
    if (rows.length !== lines.size) throw new NotFoundException('Unknown dish');
    const first = rows[0].restaurant;
    cart.restaurant_id = first.id;
    cart.restaurant_name = first.name;
    const travel = travelMinutes(profile, first);
    for (const { dish, restaurant } of rows) {
      if (first.id !== restaurant.id)
        throw new ConflictException('Only one restaurant per cart');
      const item = priceItem(profile, first, dish, lines.get(dish.id)!);
      cart.items.push(item);
      cart.total += item.subtotal;
      cart.eta_minutes = Math.max(cart.eta_minutes, dish.prep_minutes + travel);
    }
    cart.checkout_ready =
      cart.items.every((i) => !i.restriction) && cart.total <= profile.budget;
    return cart;
  }
}
