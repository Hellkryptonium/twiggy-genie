import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { emptyCart, openPage, savedProfile, shopper } from './test-page';
import { sessionQuery } from './features/auth/session';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function signedIn(
  health: () => Promise<Response>,
  cart = async () => Response.json(emptyCart),
) {
  return vi.fn((url: string) => {
    if (url === '/api/auth/get-session')
      return Promise.resolve(Response.json(shopper));
    if (url === '/api/profile')
      return Promise.resolve(Response.json(savedProfile));
    if (url === '/api/cart') return cart();
    if (url === '/api/genie/history')
      return Promise.resolve(Response.json({ turns: [] }));
    return health();
  });
}

it.each([
  ['Find a dosa', 'Find a dosa'],
  ['Spicy under ₹300', 'Show me something spicy under ₹300.'],
  ['Try Hinglish', '₹600 ke andar idli dikhao, peanuts nahi chahiye'],
])('fills an editable draft for %s without sending it', async (label, text) => {
  const fetch = signedIn(async () => Response.json({ status: 'ok' }));
  vi.stubGlobal('fetch', fetch);
  const user = userEvent.setup();
  openPage();
  await user.click(await screen.findByRole('button', { name: label }));
  const input = screen.getByLabelText('Your food request');
  expect(document.activeElement).toBe(input);
  expect(input).toHaveProperty('value', text);
  await user.keyboard(' Please.');
  expect(input).toHaveProperty('value', text + ' Please.');
  expect(screen.getByRole('button', { name: 'Send' })).toHaveProperty(
    'disabled',
    false,
  );
  expect(fetch.mock.calls.some(([url]) => url === '/api/genie/chat')).toBe(
    false,
  );
});

it('checks the API and keeps an edited suggestion local until Send', async () => {
  const fetch = signedIn(async () => Response.json({ status: 'ok' }));
  vi.stubGlobal('fetch', fetch);
  const user = userEvent.setup();
  const client = openPage();
  await screen.findByText('Connected');
  await screen.findByText('Your cart is empty');
  expect(screen.getByText('Vegetarian')).toBeTruthy();
  expect(screen.getByText('₹500 per order')).toBeTruthy();
  expect(screen.getByText('Avoiding Peanuts, Tree nuts')).toBeTruthy();
  expect(screen.queryByText('Private address')).toBeNull();
  expect(
    client.getQueryData(sessionQuery.queryKey)?.profile,
  ).not.toHaveProperty('address');
  expect(fetch).toHaveBeenCalledWith('/api/health', expect.anything());
  expect(screen.queryByRole('button', { name: 'New chat' })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Spicy under ₹300' }));
  expect(document.activeElement).toBe(screen.getByRole('textbox'));
  await user.keyboard(' No peanuts.');
  expect(screen.queryByRole('button', { name: 'Copy draft' })).toBeNull();
  expect(screen.getByRole('textbox')).toHaveProperty(
    'value',
    'Show me something spicy under ₹300. No peanuts.',
  );
  expect(fetch.mock.calls.some(([url]) => url === '/api/genie/chat')).toBe(
    false,
  );
});

it('keeps the draft when health returns HTML and a retry succeeds', async () => {
  vi.stubGlobal(
    'fetch',
    signedIn(
      vi
        .fn()
        .mockResolvedValueOnce(new Response('<html>'))
        .mockResolvedValueOnce(Response.json({ status: 'ok' })),
    ),
  );
  const user = userEvent.setup();
  openPage();
  const retry = await screen.findByRole('button', { name: /Retry/ });
  await user.type(await screen.findByRole('textbox'), 'Dosa');
  await user.click(retry);
  await screen.findByText('Connected');
  expect(screen.getByDisplayValue('Dosa')).toBeTruthy();
});

it('shows the saved cart and updates restrictions without losing a draft', async () => {
  const line = {
    dish_id: 'D0001',
    name: 'Dosa',
    quantity: 2,
    subtotal: 686,
    restriction: null,
  };
  const cart = {
    ...emptyCart,
    restaurant_name: 'Test Kitchen',
    items: [line],
    total: 686,
    budget: 1000,
    eta_minutes: 32,
    checkout_ready: true,
  };
  const read = vi
    .fn()
    .mockResolvedValueOnce(Response.json(cart))
    .mockResolvedValueOnce(
      Response.json({
        ...cart,
        budget: 500,
        checkout_ready: false,
        items: [{ ...line, restriction: 'Dish conflicts with your diet' }],
      }),
    );
  const fetch = signedIn(async () => Response.json({ status: 'ok' }), read);
  vi.stubGlobal('fetch', fetch);
  const user = userEvent.setup();
  openPage();
  const toggle = await screen.findByRole('button', { name: /Your cart · 2/ });
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  await user.click(toggle);
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  expect(screen.getByText('Test Kitchen')).toBeTruthy();
  expect(screen.getByText('2 × Dosa')).toBeTruthy();
  expect(screen.getByText('Estimated delivery in 32 min')).toBeTruthy();
  expect(fetch).toHaveBeenCalledWith(
    '/api/cart',
    expect.objectContaining({
      headers: { 'X-Profile-Id': savedProfile.id },
    }),
  );
  await user.type(screen.getByRole('textbox'), 'Dosa please');
  await user.click(screen.getByRole('button', { name: 'Refresh cart' }));
  await screen.findByText('₹186 over budget');
  expect(screen.getByText('Dish conflicts with your diet')).toBeTruthy();
  expect(screen.queryByText(/Estimated delivery/)).toBeNull();
  expect(screen.getByDisplayValue('Dosa please')).toBeTruthy();
  expect(read).toHaveBeenCalledTimes(2);
});

it('keeps the editor usable when the cart fails and retries only the cart', async () => {
  const cart = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json(emptyCart));
  const fetch = signedIn(async () => Response.json({ status: 'ok' }), cart);
  vi.stubGlobal('fetch', fetch);
  openPage();
  const user = userEvent.setup();
  const retry = await screen.findByRole('button', { name: 'Try again' });
  expect(screen.queryByText('Your cart is empty')).toBeNull();
  await user.type(screen.getByRole('textbox'), 'Idli');
  await user.click(retry);
  await screen.findByText('Your cart is empty');
  expect(screen.getByDisplayValue('Idli')).toBeTruthy();
  expect(fetch).toHaveBeenCalledTimes(6);
});

it('rechecks a changed cookie and discards the first shopper’s cart and draft', async () => {
  let switched = false;
  vi.stubGlobal('fetch', async (url: string, options: RequestInit) => {
    if (url === '/api/genie/history') return Response.json({ turns: [] });
    if (url === '/api/auth/get-session')
      return Response.json(
        switched ? { ...shopper, user: { id: 'two', name: 'Ravi' } } : shopper,
      );
    if (url === '/api/profile')
      return Response.json(
        switched
          ? { ...savedProfile, id: 'second', allergens: [] }
          : savedProfile,
      );
    if (url === '/api/cart') {
      if (
        switched &&
        new Headers(options.headers).get('X-Profile-Id') !== 'second'
      )
        return new Response(null, { status: 409 });
      return Response.json(
        switched
          ? emptyCart
          : {
              ...emptyCart,
              restaurant_name: 'First Kitchen',
              total: 200,
              items: [
                {
                  dish_id: 'D0001',
                  name: 'Dosa',
                  quantity: 1,
                  subtotal: 200,
                  restriction: null,
                },
              ],
            },
      );
    }
    return Response.json({ status: 'ok' });
  });
  openPage();
  const user = userEvent.setup();
  await screen.findByText('First Kitchen');
  await user.type(screen.getByRole('textbox'), 'Private meal');
  switched = true;
  await user.click(screen.getByRole('button', { name: 'Refresh cart' }));
  await screen.findByText('Ravi');
  await screen.findByText('Your cart is empty');
  expect(screen.queryByText('First Kitchen')).toBeNull();
  expect(screen.queryByDisplayValue('Private meal')).toBeNull();
  expect(screen.getByText('No allergens selected')).toBeTruthy();
});

it('offers a link home on an unknown page', async () => {
  vi.stubGlobal(
    'fetch',
    signedIn(async () => Response.json({ status: 'ok' })),
  );
  openPage('/missing');
  await screen.findByText('Page not found');
  expect(
    screen
      .getByRole('link', { name: 'Back to Twiggy Genie' })
      .getAttribute('href'),
  ).toBe('/');
});
