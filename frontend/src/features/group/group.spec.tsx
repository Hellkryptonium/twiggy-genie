import { act, cleanup, screen } from '@testing-library/react';
import { onlineManager } from '@tanstack/react-query';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { openPage, savedProfile, shopper } from '../../test-page';
import { openGroupKey } from './GroupOrders';

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  onlineManager.setOnline(true);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const group = {
  status: 'OPEN',
  owner: true,
  revision: 1,
  restaurant: 'Test kitchen',
  total: 300,
  budget: 500,
  checkout_ready: true,
  members: [],
  menu: [],
};

function setup() {
  sessionStorage.setItem(openGroupKey(savedProfile), '1');
  sessionStorage.setItem(
    'twiggy-group-' + savedProfile.id,
    JSON.stringify({ id: 'one' }),
  );
  const post = vi.fn(async (_init: RequestInit) =>
    Response.json({
      status: 'PREVIEW',
      reply_id: 'review',
      cart: { total: 300 },
      expires_at: new Date(Date.now() + 60000).toISOString(),
    }),
  );
  const read = vi.fn(async () => Response.json(group));
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (url === '/api/auth/get-session') return Response.json(shopper);
    if (url === '/api/profile') return Response.json(savedProfile);
    if (url === '/api/shared-orders/one')
      return init.method === 'POST' ? post(init) : read();
    return Response.json({ status: 'ok' });
  });
  openPage();
  return { post, read };
}

const button = (name: string) => screen.findByRole('button', { name });

it('drops an offline approval and reconnects with a read, requiring a fresh review', async () => {
  const { post } = setup();
  await userEvent.click(await button('Review group order'));
  const approve = await button('Place order · ₹300');
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  act(() => onlineManager.setOnline(false));
  await userEvent.click(approve);
  await screen.findByText(/offline/i);
  online.mockReturnValue(true);
  act(() => onlineManager.setOnline(true));
  await button('Review group order');
  expect(screen.queryByRole('group', { name: 'Checkout approval' })).toBeNull();
  expect(post).toHaveBeenCalledTimes(1);
});

it('keeps raw failures out of the page and recovers with a read only', async () => {
  const { post, read } = setup();
  read.mockResolvedValueOnce(
    new Response('private details', {
      status: 503,
      headers: { 'X-Request-Id': 'example-reference' },
    }),
  );
  await screen.findByText(/Reference example-reference/);
  expect(screen.queryByText(/private details/)).toBeNull();
  await userEvent.click(await button('Refresh group'));
  await button('Review group order');
  expect(post).not.toHaveBeenCalled();
});

it('refreshes the group after losing the approval response and requires review again', async () => {
  const { post, read } = setup();
  await userEvent.click(await button('Review group order'));
  const approve = await button('Place order · ₹300');
  post.mockRejectedValueOnce(new TypeError('private network error'));
  await userEvent.click(approve);
  await screen.findByText(/couldn’t confirm whether the order went through/);
  expect(screen.queryByText(/private network error/)).toBeNull();
  await button('Review group order');
  expect(read).toHaveBeenCalledTimes(3);
  expect(post).toHaveBeenCalledTimes(2);
});

it('shows a reload action if a screen fails to render', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const { read, post } = setup();
  read.mockResolvedValueOnce(
    Response.json({ status: 'OPEN', restaurant: 'private detail' }),
  );
  await button('Reload page');
  expect(screen.queryByText(/private detail/)).toBeNull();
  expect(post).not.toHaveBeenCalled();
  expect(log).toHaveBeenCalled();
});
