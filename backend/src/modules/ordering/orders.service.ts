import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { confirmations, orders } from '@twiggy/database';
import { and, eq, gt, sql } from 'drizzle-orm';
import { isDeepStrictEqual } from 'node:util';
import type { z } from 'zod';
import {
  cartOutput,
  type Cart,
  type placeInput,
  type placeOutput,
} from './contracts.js';
import { CartService, requireReady } from './cart.service.js';
import { Database } from '../../database/database.service.js';
import { statusAt } from './lifecycle.js';
import { HIGH_VALUE } from '../catalogue/policy.js';

@Injectable()
export class OrdersService {
  constructor(
    @Inject(CartService) private readonly carts: CartService,
    @Inject(Database) private readonly database: Database,
  ) {}

  preview(id: string, fitsRequest?: (cart: Cart) => boolean) {
    return this.carts.withCart(id, async (tx, profile, cart) => {
      requireReady(cart);
      if (fitsRequest && !fitsRequest(cart))
        throw new ConflictException('Cart conflicts with this request');
      await tx
        .delete(confirmations)
        .where(eq(confirmations.profileId, profile.id));
      const [preview] = await tx
        .insert(confirmations)
        .values({
          profileId: profile.id,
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
    });
  }

  place(
    id: string,
    input: z.infer<typeof placeInput>,
  ): Promise<z.infer<typeof placeOutput>> {
    return this.carts.withCart(id, async (tx, profile, cart) => {
      const [preview] = await tx
        .select()
        .from(confirmations)
        .where(
          and(
            eq(confirmations.profileId, id),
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
        if (!input.confirm_high_value) {
          await tx
            .update(confirmations)
            .set({ awaitingSecond: true })
            .where(eq(confirmations.id, preview.id));
          return {
            status: 'SECOND_CONFIRMATION_REQUIRED',
            cart,
            confirmation_id: preview.id,
            expires_at: preview.expiresAt.toISOString(),
            message: `Total is INR ${cart.total}. No order placed. Ask for a second explicit approval before retrying with confirm_high_value=true.`,
          };
        }
      }
      const [order] = await tx
        .insert(orders)
        .values({
          profileId: id,
          cart,
          city: profile.city,
          address: profile.address,
          lat: profile.lat,
          lng: profile.lng,
          placedAt: sql`clock_timestamp()`,
        })
        .returning();
      await this.carts.clear(tx, id);
      return {
        status: 'PLACED',
        order_id: order.id,
        placed_at: order.placedAt.toISOString(),
        cart,
      };
    });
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
