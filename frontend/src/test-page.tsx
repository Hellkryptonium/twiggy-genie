import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createMemoryHistory,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { render } from '@testing-library/react';
import { vi } from 'vitest';
import { routeTree } from './routeTree.gen';
import type { Cart } from './features/cart/cart';

export const savedProfile = {
  id: 'profile-one',
  city: 'Delhi',
  diet: 'veg',
  budget: 500,
  allergens: ['peanut', 'tree_nut'],
  address: 'Private address',
};

export const emptyCart: Cart = {
  restaurant_name: null,
  items: [],
  total: 0,
  budget: 500,
  eta_minutes: 0,
  checkout_ready: false,
};

export const shopper = {
  user: { id: 'one', name: 'Asha' },
  session: {
    expiresAt: new Date(Date.now() + 600000).toISOString(),
    token: 'private',
  },
};

export function openPage(path = '/') {
  vi.stubGlobal('scrollTo', vi.fn());
  const client = new QueryClient();
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return client;
}
