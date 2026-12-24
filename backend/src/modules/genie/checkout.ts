import { randomUUID } from 'node:crypto';
import type { Conversation } from './conversation.js';
import {
  placeOutput,
  previewOutput,
  type Cart,
} from '../ordering/contracts.js';

export type CallTool = (
  name: string,
  args?: Record<string, unknown>,
) => Promise<unknown>;

function summary(cart: Cart) {
  const lines = cart.items.map(
    (i) => `${i.quantity} × ${i.name} (₹${i.unit_price} each) = ₹${i.subtotal}`,
  );
  return [
    cart.restaurant_name,
    ...lines,
    `Total ₹${cart.total} · ${cart.eta_minutes} min`,
  ].join('\n');
}

// Each prompt gets a new reply ID. A retry of the first yes cannot count as the second.
export class Checkout {
  constructor(private readonly pending: Pick<Conversation, 'bind' | 'take'>) {}

  private async prompt(
    session: string,
    cart: Cart,
    confirmationId: string,
    expiresAt: string,
    second: boolean,
  ) {
    const replyId = randomUUID();
    if (!(await this.pending.bind(session, confirmationId, replyId, second)))
      return {
        status: 'STALE',
        reply: 'The preview changed. Please preview your cart again.',
      };
    const question = second
      ? 'This exceeds ₹2,000. Reply yes again to place it.'
      : 'Reply yes to place this order.';
    return {
      status: second ? 'SECOND_CONFIRMATION_REQUIRED' : 'PREVIEW',
      cart,
      reply_id: replyId,
      expires_at: expiresAt,
      reply: summary(cart) + '\n' + question,
    };
  }

  async preview(session: string, call: CallTool) {
    const result = await call('preview_order');
    if (!result)
      return {
        status: 'BLOCKED',
        reply: 'Your cart isn’t ready. Check the items and budget.',
      };
    const p = previewOutput.parse(result);
    return this.prompt(session, p.cart, p.confirmation_id, p.expires_at, false);
  }

  async respond(
    session: string,
    call: CallTool,
    message: string,
    replyTo?: string,
  ) {
    const stale = {
      status: 'STALE',
      reply: 'Please preview your cart again before confirming.',
    };
    const yes = /^yes[.!]?$/i.test(message);
    if (yes && !replyTo) return stale;
    const current = await this.pending.take(session, replyTo);
    if (replyTo && !current) return stale;
    if (/^no[.!]?$/i.test(message))
      return {
        status: 'DECLINED',
        reply: 'No order placed. Your cart is unchanged.',
      };
    if (!yes) return;
    if (!current || current.expiresAt.getTime() <= Date.now()) return stale;
    const result = await call('place_order', {
      confirmation_id: current.confirmationId,
      confirm_high_value: current.second,
    });
    if (!result) return stale;
    const placed = placeOutput.parse(result);
    if (placed.status === 'SECOND_CONFIRMATION_REQUIRED')
      return this.prompt(
        session,
        placed.cart,
        current.confirmationId,
        current.expiresAt.toISOString(),
        true,
      );
    return {
      status: placed.status,
      order_id: placed.order_id,
      cart: placed.cart,
      reply: `Order placed.\n${summary(placed.cart)}`,
    };
  }
}
