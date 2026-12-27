import { useQueryClient } from '@tanstack/react-query';
import { sessionQuery } from '../auth/session';
import type { Cart } from '../cart/cart';
import { offline, withReference } from '../../lib/request';

export const pendingInvite = 'twiggy-join';

export type GroupLink = { id: string; invite?: string };
export type Contribution = {
  name: string;
  mine: boolean;
  subtotal: number;
  blocked: boolean;
  items: Pick<
    Cart['items'][number],
    'dish_id' | 'name' | 'quantity' | 'subtotal'
  >[];
};
export type OpenGroup = {
  status: 'OPEN';
  owner: boolean;
  revision: number;
  restaurant: string;
  invite_expires_at: string;
  total: number;
  budget: number;
  checkout_ready: boolean;
  members: Contribution[];
  menu: {
    id: string;
    name: string;
    price: number;
    veg_type: string;
    allergens: string[];
  }[];
};
export type Group =
  | OpenGroup
  | {
      status: 'PLACED' | 'CANCELLED';
      owner: boolean;
      order_id?: string;
      total: number;
    };
export type Review = {
  status: 'PREVIEW' | 'SECOND_CONFIRMATION_REQUIRED';
  reply_id: string;
  expires_at: string;
  cart: Cart;
};
export type Action =
  | { action: 'set'; dish_id: string; quantity: number; previous: number }
  | { action: 'preview'; revision: number }
  | { action: 'reply'; reply_id: string; answer: 'yes' | 'no' };

// A paused mutation can run when the browser reconnects even with retry disabled.
export const groupRequest = { networkMode: 'always', retry: false } as const;

function groupError(path: string, status: number) {
  if (status === 401) return 'Sign in again to open this group order.';
  if (status === 403) return 'Only the organiser can approve the group order.';
  if (status === 429)
    return 'Too many requests. Wait a moment and refresh the group.';
  if (path === 'shared-orders/join')
    return status === 409
      ? 'Check that your delivery city matches and the group is still open.'
      : 'This invitation is invalid or has expired. Ask for a new link.';
  if (path === 'shared-orders')
    return 'Check the restaurant and your group budget, then try again.';
  if (path.endsWith('/cancel'))
    return 'Check the latest order status. Preparation may have started.';
  if (status === 404)
    return 'This group order is unavailable. Check your invitation.';
  return 'Check the latest group total, items and budget before trying again.';
}

export function useGroupApi(profileId: string) {
  const client = useQueryClient();
  return async function request<T>(
    path: string,
    body?: object,
    signal?: AbortSignal,
  ): Promise<T> {
    if (offline())
      throw new Error(
        'You’re offline. Reconnect and check the group before trying again.',
      );
    const timeout = AbortSignal.timeout(12000);
    const approving = body && 'answer' in body && body.answer === 'yes';
    const failed = approving
      ? 'I couldn’t confirm whether the order went through. Check the group status before approving again.'
      : body
        ? 'I couldn’t confirm that change. Check the group before trying again.'
        : 'Couldn’t load the group order. Check your connection and try again.';
    const response = await fetch('/api/' + path, {
      method: body ? 'POST' : 'GET',
      headers: {
        'X-Profile-Id': profileId,
        ...(body && { 'Content-Type': 'application/json' }),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    }).catch(() => null);
    if (!response || response.status >= 500)
      throw new Error(withReference(failed, response));
    if (!response.ok) {
      if (response.status === 401 || response.status === 409)
        await client.invalidateQueries({ queryKey: sessionQuery.queryKey });
      throw new Error(
        withReference(groupError(path, response.status), response),
      );
    }
    return response.json().catch(() => {
      throw new Error(withReference(failed, response));
    });
  };
}
