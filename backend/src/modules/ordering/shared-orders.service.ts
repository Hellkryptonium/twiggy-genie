import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { and, eq, getTableColumns, gt, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  confirmations,
  dishes,
  orders,
  profiles,
  restaurants,
  user,
  sharedOrders,
  sharedOrderMembers as members,
  sharedOrderItems as items,
} from '@twiggy/database';
import { Database } from '../../database/database.service.js';
import { publicProfile } from '../identity/identity.service.js';
import { allowsDish, travelMinutes } from '../catalogue/policy.js';
import { priceItem, requireReady, type Transaction } from './cart.service.js';
import { OrdersService } from './orders.service.js';
import { addInput, type Cart } from './contracts.js';

export const createGroup = z.strictObject({
  restaurant_id: z.string().regex(/^R\d{3}$/),
  budget: z.int().positive().max(2147483647),
});
export const joinGroup = z.strictObject({
  invite: z.string().regex(/^[\w-]{43}$/),
});
export const groupAction = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('set'),
    dish_id: addInput.shape.dish_id,
    quantity: z.int().min(0).max(99),
    previous: z.int().min(0).max(99),
  }),
  z.strictObject({
    action: z.literal('preview'),
    revision: z.int().nonnegative(),
  }),
  z.strictObject({
    action: z.literal('reply'),
    reply_id: z.uuid(),
    answer: z.enum(['yes', 'no']),
  }),
]);

type Shopper = { id: string; sessionId: string };
type Group = typeof sharedOrders.$inferSelect;
const digest = (invite: string) =>
  createHash('sha256').update(invite).digest('hex');

@Injectable()
export class SharedOrdersService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(OrdersService) private readonly checkout: OrdersService,
  ) {}

  async create(owner: Shopper, input: z.infer<typeof createGroup>) {
    const invite = randomBytes(32).toString('base64url');
    return this.database.db.transaction(async (tx) => {
      const [profile] = await tx
        .select()
        .from(profiles)
        .where(eq(profiles.id, owner.id))
        .for('update');
      if (input.budget > profile.budget)
        throw new ConflictException('Group budget exceeds your saved budget.');
      const [restaurant] = await tx
        .select()
        .from(restaurants)
        .where(eq(restaurants.id, input.restaurant_id))
        .for('share');
      if (!restaurant?.is_open || restaurant.city !== profile.city)
        throw new ConflictException('Restaurant unavailable in your city.');
      const [group] = await tx
        .insert(sharedOrders)
        .values({
          ownerId: owner.id,
          restaurantId: restaurant.id,
          budget: input.budget,
          inviteHash: digest(invite),
          inviteExpiresAt: sql`clock_timestamp() + interval '30 minutes'`,
        })
        .returning();
      await tx
        .insert(members)
        .values({ sharedOrderId: group.id, profileId: owner.id });
      return { id: group.id, invite };
    });
  }

  join(shopper: Shopper, invite: string) {
    return this.database.db.transaction(async (tx) => {
      const [group] = await tx
        .select()
        .from(sharedOrders)
        .where(
          and(
            eq(sharedOrders.inviteHash, digest(invite)),
            gt(sharedOrders.inviteExpiresAt, sql`clock_timestamp()`),
          ),
        )
        .for('update');
      if (!group)
        throw new NotFoundException(
          'This invitation is invalid or has expired.',
        );
      const [placed] = await tx
        .select({ id: orders.id })
        .from(orders)
        .where(eq(orders.sharedOrderId, group.id));
      if (placed)
        throw new ConflictException('This group has already ordered.');
      const [restaurant] = await tx
        .select()
        .from(restaurants)
        .where(eq(restaurants.id, group.restaurantId));
      const [profile] = await tx
        .select()
        .from(profiles)
        .where(eq(profiles.id, shopper.id))
        .for('share');
      if (profile.city !== restaurant.city)
        throw new ConflictException(
          'Choose the same delivery city as the group before joining.',
        );
      if (!restaurant.is_open)
        throw new ConflictException('This restaurant is closed.');
      const added = await tx
        .insert(members)
        .values({ sharedOrderId: group.id, profileId: shopper.id })
        .onConflictDoNothing()
        .returning();
      if (added.length) await this.changed(tx, group.id);
      return { id: group.id };
    });
  }

  private async changed(tx: Transaction, id: string) {
    await tx
      .update(sharedOrders)
      .set({ revision: sql`${sharedOrders.revision} + 1` })
      .where(eq(sharedOrders.id, id));
    await tx.delete(confirmations).where(eq(confirmations.sharedOrderId, id));
  }

  // All writers take the group lock before reading contributions or approving.
  run(shopper: Shopper, id: string, action?: z.infer<typeof groupAction>) {
    return this.database.db.transaction(async (tx) => {
      const [group] = await tx
        .select(getTableColumns(sharedOrders))
        .from(sharedOrders)
        .innerJoin(members, eq(members.sharedOrderId, sharedOrders.id))
        .where(and(eq(sharedOrders.id, id), eq(members.profileId, shopper.id)))
        .for(action ? 'update' : 'share', { of: sharedOrders });
      if (!group) throw new NotFoundException('Group order unavailable.');
      const owner = group.ownerId === shopper.id;
      if (action && action.action !== 'set' && !owner)
        throw new ForbiddenException('Only the group owner can check out.');
      const [placed] = await tx
        .select({
          id: orders.id,
          cancelled: orders.cancelledAt,
          cart: orders.cart,
        })
        .from(orders)
        .where(eq(orders.sharedOrderId, id));
      if (placed) {
        if (action)
          throw new ConflictException('This group has already ordered.');
        return {
          status: placed.cancelled ? 'CANCELLED' : 'PLACED',
          owner,
          order_id: owner ? placed.id : undefined,
          total: (placed.cart as Cart).total,
        };
      }
      if (action?.action === 'reply' && action.answer === 'no') {
        const cleared = await tx
          .delete(confirmations)
          .where(
            and(
              eq(confirmations.sharedOrderId, id),
              eq(confirmations.id, action.reply_id),
              eq(confirmations.genieSessionId, shopper.sessionId),
            ),
          )
          .returning();
        if (!cleared.length)
          throw new ConflictException('That preview is no longer active.');
        return { status: 'DECLINED' };
      }
      if (action?.action === 'set') {
        const key = and(
          eq(items.sharedOrderId, id),
          eq(items.profileId, shopper.id),
          eq(items.dishId, action.dish_id),
        );
        const [old] = await tx.select().from(items).where(key);
        if ((old?.quantity ?? 0) !== action.previous)
          throw new ConflictException(
            'Your quantity changed. Refresh the group order.',
          );
        if (!action.quantity) {
          if (!old)
            throw new NotFoundException('That dish is not in your items.');
          await tx.delete(items).where(key);
        } else {
          const [match] = await tx
            .select({ id: dishes.id })
            .from(dishes)
            .where(
              and(
                eq(dishes.id, action.dish_id),
                eq(dishes.restaurant_id, group.restaurantId),
              ),
            );
          if (!match)
            throw new ConflictException(
              'Choose a dish from the group restaurant.',
            );
          await tx
            .insert(items)
            .values({
              sharedOrderId: id,
              profileId: shopper.id,
              dishId: action.dish_id,
              quantity: action.quantity,
            })
            .onConflictDoUpdate({
              target: [items.sharedOrderId, items.profileId, items.dishId],
              set: { quantity: action.quantity },
            });
          // A failed eligibility or budget check rolls the write back.
          const updated = await this.price(tx, group, shopper.id);
          requireReady(updated.cart);
        }
        await this.changed(tx, id);
        return { status: 'UPDATED' };
      }

      const { cart, profile, view } = await this.price(
        tx,
        group,
        shopper.id,
        !!action,
      );
      if (!action) return view;
      const scope = { id, sessionId: shopper.sessionId };
      if (action.action === 'preview') {
        if (action.revision !== group.revision)
          throw new ConflictException(
            'Group changed. Review the latest total.',
          );
        const preview = await this.checkout.previewLocked(
          tx,
          profile,
          cart,
          scope,
        );
        return {
          status: 'PREVIEW',
          reply_id: preview.confirmation_id,
          expires_at: preview.expires_at,
          cart,
        };
      }
      const result = await this.checkout.placeLocked(
        tx,
        profile,
        cart,
        { confirmation_id: action.reply_id },
        scope,
      );
      return {
        status: result.status,
        reply_id: result.confirmation_id,
        expires_at: result.expires_at,
        cart,
        order_id: result.order_id,
      };
    });
  }

  private async price(
    tx: Transaction,
    group: Group,
    viewer: string,
    writing = true,
  ) {
    // Lock in a stable order even if two groups share some participants.
    const people = await tx
      .select({ profile: profiles, name: user.name })
      .from(members)
      .innerJoin(profiles, eq(members.profileId, profiles.id))
      .innerJoin(user, eq(profiles.userId, user.id))
      .where(eq(members.sharedOrderId, group.id))
      .orderBy(profiles.id)
      .for(writing ? 'update' : 'share', { of: profiles });
    const profile = publicProfile(
      people.find((p) => p.profile.id === group.ownerId)?.profile,
    );
    const me = publicProfile(
      people.find((p) => p.profile.id === viewer)?.profile,
    );
    const [restaurant] = await tx
      .select()
      .from(restaurants)
      .where(eq(restaurants.id, group.restaurantId))
      .for('share');
    const menu = await tx
      .select()
      .from(dishes)
      .where(eq(dishes.restaurant_id, group.restaurantId))
      .orderBy(dishes.id)
      .for('share');
    const lines = await tx
      .select()
      .from(items)
      .where(eq(items.sharedOrderId, group.id))
      .orderBy(items.dishId);
    const travel = travelMinutes(profile, restaurant);
    const cart: Cart = {
      restaurant_id: restaurant.id,
      restaurant_name: restaurant.name,
      budget: Math.min(group.budget, profile.budget),
      total: 0,
      eta_minutes: 0,
      checkout_ready: false,
      items: [],
    };
    const contributions = people.map((person) => {
      const member = publicProfile(person.profile);
      let subtotal = 0;
      const own = lines
        .filter((l) => l.profileId === member.id)
        .map((line) => {
          const dish = menu.find((d) => d.id === line.dishId);
          if (!dish)
            throw new ConflictException('The restaurant menu changed.');
          const item = priceItem(member, restaurant, dish, line.quantity);
          cart.items.push(item);
          cart.eta_minutes = Math.max(
            cart.eta_minutes,
            travel + dish.prep_minutes,
          );
          subtotal += item.subtotal;
          return item;
        });
      cart.total += subtotal;
      const blocked =
        subtotal > member.budget || own.some((i) => i.restriction);
      if (blocked && own.length)
        own[0].restriction = 'A member needs to review their items.';
      return {
        name: person.name,
        mine: member.id === viewer,
        subtotal,
        blocked,
        items: own.map(({ dish_id, name, quantity, subtotal }) => ({
          dish_id,
          name,
          quantity,
          subtotal,
        })),
      };
    });
    if (profile.city !== restaurant.city && cart.items.length)
      cart.items[0].restriction = 'The owner’s delivery city changed.';
    cart.checkout_ready =
      cart.items.length > 0 &&
      cart.total <= cart.budget &&
      cart.items.every((i) => !i.restriction);
    return {
      cart,
      profile,
      view: {
        status: 'OPEN',
        owner: viewer === profile.id,
        restaurant: restaurant.name,
        revision: group.revision,
        invite_expires_at: group.inviteExpiresAt.toISOString(),
        budget: cart.budget,
        total: cart.total,
        checkout_ready: cart.checkout_ready,
        members: contributions,
        menu: menu
          .filter((d) => allowsDish(me, restaurant, d))
          .map(({ id, name, price, allergens, veg_type }) => ({
            id,
            name,
            price,
            allergens,
            veg_type,
          })),
      },
    };
  }
}
