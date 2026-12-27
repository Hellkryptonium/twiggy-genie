import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { confirmations, orders } from '@twiggy/database';
import { and, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { z } from 'zod';
import {
  cartOutput,
  type Cart,
  type placeInput,
  type placeOutput,
} from './contracts.js';
import { CartService, requireReady, type Transaction } from './cart.service.js';
import type { Profile } from '../identity/profile.js';
import { Database } from '../../database/database.service.js';
import { statusAt } from './lifecycle.js';
import { HIGH_VALUE } from '../catalogue/policy.js';
import type { CartLimits } from './cart-limits.js';

type GroupCheckout = { id: string; sessionId: string };

@Injectable()
export class OrdersService {
  constructor(
    @Inject(CartService) private readonly carts: CartService,
    @Inject(Database) private readonly database: Database,
  ) {}

  preview(
    id: string,
    fitsRequest?: (cart: Cart) => boolean,
    limits?: CartLimits,
  ) {
    return this.carts.withCart(
      id,
      async (tx, profile, cart) => {
        if (fitsRequest && !fitsRequest(cart))
          throw new ConflictException('Cart conflicts with this request');
        return this.previewLocked(tx, profile, cart);
      },
      undefined,
      limits,
    );
  }

  // Both callers hold the cart lock and the owner's profile lock.
  async previewLocked(
    tx: Transaction,
    profile: Profile,
    cart: Cart,
    group?: GroupCheckout,
  ) {
    requireReady(cart);
    await tx
      .delete(confirmations)
      .where(eq(confirmations.profileId, profile.id));
    const [preview] = await tx
      .insert(confirmations)
      .values({
        profileId: profile.id,
        sharedOrderId: group?.id,
        genieSessionId: group?.sessionId,
        cart,
        expiresAt: sql`clock_timestamp() + interval '5 minutes'`,
      })
      .returning();
    return {
      cart,
      confirmation_id: preview.id,
      expires_at: preview.expiresAt.toISOString(),
      requires_second_confirmation: cart.total > HIGH_VALUE,
    };
  }

  place(
    id: string,
    input: z.infer<typeof placeInput>,
  ): Promise<z.infer<typeof placeOutput>> {
    return this.carts.withCart(id, (tx, profile, cart) =>
      this.placeLocked(tx, profile, cart, input),
    );
  }

  async placeLocked(
    tx: Transaction,
    profile: Profile,
    cart: Cart,
    input: z.infer<typeof placeInput>,
    group?: GroupCheckout,
  ): Promise<z.infer<typeof placeOutput>> {
    const id = profile.id;
    const [preview] = await tx
      .select()
      .from(confirmations)
      .where(
        and(
          eq(confirmations.profileId, id),
          group
            ? and(
                eq(confirmations.sharedOrderId, group.id),
                eq(confirmations.genieSessionId, group.sessionId),
              )
            : isNull(confirmations.sharedOrderId),
          eq(confirmations.id, input.confirmation_id),
          gt(confirmations.expiresAt, sql`clock_timestamp()`),
        ),
      )
      .for('update');
    if (!preview)
      throw new ConflictException(
        'Invalid or expired confirmation. Preview the cart again.',
      );
    requireReady(cart);
    if (!isDeepStrictEqual(preview.cart, cart))
      throw new ConflictException('Cart changed. Preview the cart again.');
    if (cart.total > HIGH_VALUE) {
      if (input.confirm_high_value && !preview.awaitingSecond)
        throw new ConflictException(
          'First confirm the preview without confirm_high_value',
        );
      if (group ? !preview.awaitingSecond : !input.confirm_high_value) {
        // The shared web prompt needs a new ID so replaying the first yes cannot place.
        const nextId = group ? randomUUID() : preview.id;
        await tx
          .update(confirmations)
          .set({ awaitingSecond: true, id: nextId })
          .where(eq(confirmations.id, preview.id));
        return {
          status: 'SECOND_CONFIRMATION_REQUIRED',
          cart,
          confirmation_id: nextId,
          expires_at: preview.expiresAt.toISOString(),
          message: `Total is INR ${cart.total}. No order placed. Ask for a second explicit approval before retrying with confirm_high_value=true.`,
        };
      }
    }
    const [order] = await tx
      .insert(orders)
      .values({
        profileId: id,
        sharedOrderId: group?.id,
        cart,
        city: profile.city,
        address: profile.address,
        lat: profile.lat,
        lng: profile.lng,
        placedAt: sql`clock_timestamp()`,
      })
      .returning();
    if (group)
      await tx.delete(confirmations).where(eq(confirmations.id, preview.id));
    else await this.carts.clear(tx, id);
    return {
      status: 'PLACED',
      order_id: order.id,
      placed_at: order.placedAt.toISOString(),
      cart,
    };
  }

  async recent(profileId: string) {
    const rows = await this.database.db
      .select({
        id: orders.id,
        placedAt: orders.placedAt,
        cancelledAt: orders.cancelledAt,
        sharedOrderId: orders.sharedOrderId,
        cart: orders.cart,
        now: sql<string>`statement_timestamp()`,
      })
      .from(orders)
      .where(eq(orders.profileId, profileId))
      .orderBy(desc(orders.placedAt), desc(orders.id))
      .limit(5);

    return {
      orders: rows.map((row) => {
        const { restaurant_name, items, total } = cartOutput.parse(row.cart);
        const elapsed = new Date(row.now).getTime() - row.placedAt.getTime();
        return {
          order_id: row.id,
          placed_at: row.placedAt.toISOString(),
          status: statusAt(elapsed, row.cancelledAt !== null),
          group: row.sharedOrderId !== null,
          restaurant_name,
          items: items.map(({ name, quantity, subtotal }) => ({
            name,
            quantity,
            subtotal,
          })),
          total,
        };
      }),
    };
  }

  track(profileId: string, orderId: string) {
    return this.readOrder(profileId, orderId, false);
  }

  cancel(profileId: string, orderId: string) {
    return this.readOrder(profileId, orderId, true);
  }

  private readOrder(profileId: string, orderId: string, cancel: boolean) {
    return this.database.db.transaction(async (tx) => {
      const owned = and(
        eq(orders.id, orderId),
        eq(orders.profileId, profileId),
      );
      const query = tx.select().from(orders).where(owned);
      const [order] = await (cancel ? query.for('update') : query);
      if (!order) throw new NotFoundException('Order not found');
      // Read the database clock after any wait for a concurrent cancellation.
      const { rows } = await tx.execute<{ now: string }>(
        sql`select clock_timestamp() as now`,
      );
      const now = new Date(rows[0].now);
      const elapsed = now.getTime() - order.placedAt.getTime();
      let status = statusAt(elapsed, order.cancelledAt !== null);
      const canCancel = status === 'PLACED' || status === 'ACCEPTED';
      if (cancel && !order.cancelledAt) {
        if (!canCancel)
          throw new ConflictException('Preparation has already started');
        await tx.update(orders).set({ cancelledAt: now }).where(owned);
        order.cancelledAt = now;
        status = 'CANCELLED';
      }
      return {
        order_id: order.id,
        status,
        placed_at: order.placedAt.toISOString(),
        cancelled_at: order.cancelledAt?.toISOString() ?? null,
        can_cancel: canCancel && !cancel,
        cart: cartOutput.parse(order.cart),
      };
    });
  }
}
