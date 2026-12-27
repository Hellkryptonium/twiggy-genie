import { queryOptions } from '@tanstack/react-query';
import { RequestError } from '../../lib/request';
import { sessionQuery } from '../auth/session';

export type Cart = {
  restaurant_id?: string | null;
  restaurant_name: string | null;
  items: {
    dish_id: string;
    name: string;
    quantity: number;
    subtotal: number;
    restriction: string | null;
  }[];
  total: number;
  budget: number;
  eta_minutes: number;
  checkout_ready: boolean;
};

export function cartQuery(profileId: string) {
  return queryOptions({
    queryKey: ['cart', profileId],
    gcTime: 0,
    retry: false,
    networkMode: 'always',
    queryFn: async ({ signal, client }): Promise<Cart> => {
      const response = await fetch('/api/cart', {
        headers: { 'X-Profile-Id': profileId },
        signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
      });
      if ([401, 404, 409].includes(response.status))
        await client.invalidateQueries({ queryKey: sessionQuery.queryKey });
      if (!response.ok)
        throw new RequestError('Couldn’t load your cart.', response);
      return response.json();
    },
  });
}
