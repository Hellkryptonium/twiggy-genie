import { act, cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { emptyCart, openPage, savedProfile, shopper } from '../../test-page';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const encode = (event: object) =>
  new TextEncoder().encode(JSON.stringify(event) + '\n');
const headers = {
  'Content-Type': 'application/x-ndjson',
  'X-Request-Id': 'synthetic-reference',
};
const highCart = {
  ...emptyCart,
  restaurant_name: 'Kitchen',
  budget: 3000,
  total: 2100,
  checkout_ready: true,
  items: [
    {
      dish_id: 'D0558',
      name: 'Dosa',
      quantity: 21,
      subtotal: 2100,
      restriction: null,
    },
  ],
};
const expires_at = new Date(Date.now() + 300000).toISOString();
function setup(turns: object[] = []) {
  let stream!: ReadableStreamDefaultController<Uint8Array>;
  const post = vi.fn(
    (_init: RequestInit) =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            stream = controller;
          },
        }),
        { headers },
      ),
  );
  const cart = vi.fn(() => Response.json(emptyCart));
  const history = vi.fn(() =>
    Response.json({ turns, pending: { reply_id: 'previous' } }),
  );
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (url === '/api/auth/get-session') return Response.json(shopper);
    if (url === '/api/profile') return Response.json(savedProfile);
    if (url === '/api/cart') return cart();
    if (url === '/api/genie/history') return history();
    if (url === '/api/genie/chat') return post(init);
    return Response.json({ status: 'ok' });
  });
  const user = userEvent.setup();
  openPage();
  return {
    cart,
    history,
    post,
    send: async (text: string) => {
      const field = await screen.findByRole('textbox');
      await user.type(field, text + '{Enter}');
    },
    chunk: async (...events: object[]) => {
      await act(async () => {
        for (const event of events)
          stream.enqueue(
            ArrayBuffer.isView(event) ? (event as Uint8Array) : encode(event),
          );
      });
    },
    close: async () => {
      await act(async () => stream.close());
    },
  };
}

it('shows live tools, handles split UTF-8 and refreshes the cart only after completion', async () => {
  const { post, send, chunk, cart } = setup();
  await send('Find a dosa');
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
  expect(post.mock.calls[0][0]).toMatchObject({
    headers: {
      'X-Profile-Id': savedProfile.id,
      'X-Genie-Debug': '1',
      Accept: 'application/x-ndjson',
    },
    body: JSON.stringify({ message: 'Find a dosa' }),
  });
  await chunk({ type: 'start' }, { type: 'tool', name: 'search_restaurants' });
  expect(await screen.findByText('Running')).toBeTruthy();
  expect(screen.getByTitle('search_restaurants').textContent).toContain(
    'Search restaurants',
  );
  expect(screen.getByRole('button', { name: 'Sending…' })).toHaveProperty(
    'disabled',
    true,
  );
  const line = encode({ type: 'text', text: 'Dosa · ₹343' });
  const split = line.indexOf(0xe2) + 1;
  await chunk(
    { type: 'tool', name: 'search_restaurants', ok: true },
    line.slice(0, split),
  );
  await chunk(line.slice(split));
  await screen.findByText('Dosa · ₹343');
  expect(cart).toHaveBeenCalledTimes(1);
  await chunk({
    type: 'done',
    status: 'MATCHES',
    diagnostics: { calls: 0, failed: 0, ms: 42 },
  });
  await screen.findByText('Direct · 0 model calls · 42 ms');
  await waitFor(() => expect(cart).toHaveBeenCalledTimes(2));
  expect(screen.getAllByText('Dosa · ₹343')).toHaveLength(1);
  expect(screen.getByText('Done')).toBeTruthy();
});

it('shows measured model attempts and distinguishes a cooldown from a direct answer', async () => {
  const { send, chunk } = setup();
  await send('who are you');
  await chunk(
    { type: 'text', text: 'A reply' },
    {
      type: 'done',
      status: 'CLARIFY',
      diagnostics: { calls: 2, failed: 1, ms: 820 },
    },
  );
  await screen.findByText('Gemini · 2 model calls · 1 failed · 820 ms');
  await send('What do you recommend?');
  await chunk({
    type: 'error',
    code: 'GEMINI_RATE_LIMITED',
    diagnostics: { calls: 0, failed: 0, ms: 17 },
  });
  await screen.findByText('No model request · 0 model calls · 17 ms');
});

function mockTracking() {
  const streams: Stream[] = [];
  class Stream {
    static CLOSED = 2;
    readyState = 1;
    onerror?: () => void;
    onmessage?: (event: { data: string }) => void;
    close = vi.fn();
    constructor(readonly url: string) {
      streams.push(this);
    }
    update(status: string, order_id = 'abc') {
      act(() =>
        this.onmessage?.({ data: JSON.stringify({ order_id, status }) }),
      );
    }
  }
  vi.stubGlobal('EventSource', Stream);
  return streams;
}

it('tracks the placed order in chat and recovers after a dropped stream without resending approval', async () => {
  const streams = mockTracking();
  const { send, chunk, post } = setup();
  await send('yes');
  await chunk(
    { type: 'text', text: 'Order placed.' },
    { type: 'done', status: 'PLACED', order_id: 'abc' },
  );
  await waitFor(() => expect(streams).toHaveLength(1));
  const stream = streams[0];
  expect(stream.url).toBe('/api/orders/abc/events');
  stream.update('ACCEPTED');
  stream.update('CANCELLED', 'other');
  expect(screen.getByText('Restaurant accepted')).toBeTruthy();
  stream.readyState = 0;
  act(() => stream.onerror?.());
  expect(screen.getByText('Reconnecting…')).toBeTruthy();
  stream.update('OUT_FOR_DELIVERY');
  expect(screen.queryByText('Reconnecting…')).toBeNull();
  expect(screen.getByText('Out for delivery')).toBeTruthy();
  stream.update('DELIVERED');
  expect(screen.getByText('Delivered')).toBeTruthy();
  expect(stream.close).toHaveBeenCalled();
  expect(streams).toHaveLength(1);
  expect(post).toHaveBeenCalledTimes(1);
});

it('restores saved orders, retries a closed stream and cleans up on exit', async () => {
  const streams = mockTracking();
  const { post } = setup(
    ['abc', 'def'].map((order_id) => ({
      status: 'PLACED',
      order_id,
      message: 'yes',
      reply: 'Order placed.',
    })),
  );
  await waitFor(() => expect(streams).toHaveLength(2));
  streams[0].readyState = 2;
  act(() => streams[0].onerror?.());
  await userEvent
    .setup()
    .click(screen.getByRole('button', { name: 'Retry tracking' }));
  expect(streams[2].url).toBe('/api/orders/abc/events');
  streams[2].update('CANCELLED');
  expect(screen.getByText('Order cancelled')).toBeTruthy();
  expect(streams[2].close).toHaveBeenCalled();
  expect(streams[1].close).not.toHaveBeenCalled();
  cleanup();
  expect(streams[1].close).toHaveBeenCalled();
  expect(post).not.toHaveBeenCalled();
});

it('binds a typed yes only to the latest completed preview and rotates the second approval', async () => {
  const { post, send, chunk, cart } = setup([
    { message: 'checkout', reply: 'Old preview', status: 'PREVIEW', trace: [] },
  ]);
  await screen.findByText(/Past preview/);
  cart.mockImplementation(() => Response.json(highCart));
  await send('checkout');
  for (const [id, status] of [
    ['first', 'PREVIEW'],
    ['second', 'SECOND_CONFIRMATION_REQUIRED'],
  ]) {
    await chunk(
      { type: 'text', text: 'Review ₹2,100' },
      { type: 'done', status, reply_id: id, expires_at, cart: highCart },
    );
    await screen.findByRole('button', { name: 'Send' });
    await send('yes');
    await waitFor(() =>
      expect(post.mock.calls.at(-1)?.[0].body).toBe(
        JSON.stringify({ message: 'yes', reply_to: id }),
      ),
    );
  }
  await chunk(
    { type: 'text', text: 'Order placed.' },
    { type: 'done', status: 'PLACED' },
  );
  await screen.findByText('Order placed.');
});

it('offers read-only alternatives when a search has no matches', async () => {
  const { post, send, chunk } = setup();
  await send('Find a dosa');
  await chunk(
    { type: 'text', text: 'No matches.' },
    { type: 'done', status: 'UNAVAILABLE', can_browse: true },
  );
  await userEvent
    .setup()
    .click(await screen.findByRole('button', { name: 'Show alternatives' }));
  expect(post.mock.calls[1][0].body).toBe(
    JSON.stringify({ message: 'Show alternatives' }),
  );
  await chunk(
    { type: 'text', text: 'Other options' },
    { type: 'done', status: 'MATCHES' },
  );
  await screen.findByText('Other options');
});

it('renders the saved dish data and selects the displayed ID, never a fresh position', async () => {
  const dish = {
    id: 'D0052',
    name: 'Kung Pao Chicken',
    restaurant_id: 'R003',
    restaurant_name: 'Royal Point 3',
    price: 231,
    eta_minutes: 32,
    veg_type: 'nonveg',
    spice_level: 3,
    rating: 4.3,
    allergens: ['soy'],
  };
  const { post, chunk, send } = setup();
  await send('Find dinner');
  await chunk(
    { type: 'text', text: 'Match' },
    { type: 'done', status: 'MATCHES', dishes: [dish] },
  );
  const add = await screen.findByRole('button', {
    name: /Add 1 × Kung Pao Chicken/,
  });
  expect(screen.getByText('Contains Soy')).toBeTruthy();
  expect(screen.getByText('32 min')).toBeTruthy();
  expect(screen.getByText('₹231')).toBeTruthy();
  await userEvent.setup().click(add);
  expect(post.mock.calls.at(-1)?.[0].body).toBe(
    JSON.stringify({ message: 'Add D0052' }),
  );
  await chunk(
    { type: 'text', text: 'No longer available' },
    { type: 'done', status: 'BLOCKED' },
  );
  await screen.findByText('No longer available');
  expect(screen.queryByRole('button', { name: /Add 1 ×/ })).toBeNull();
});

it('requires separate clicks for both approvals and clears them on decline', async () => {
  const { cart, post, chunk, send } = setup();
  cart.mockImplementation(() => Response.json(highCart));
  const user = userEvent.setup();
  await send('checkout');
  await chunk(
    { type: 'text', text: 'Review order total' },
    {
      type: 'done',
      status: 'PREVIEW',
      reply_id: 'a',
      cart: highCart,
      expires_at,
    },
  );
  await user.click(
    await screen.findByRole('button', { name: /Continue · ₹2,100/ }),
  );
  expect(post.mock.calls[1][0].body).toBe(
    JSON.stringify({ message: 'yes', reply_to: 'a' }),
  );
  await chunk(
    { type: 'text', text: 'Please confirm again' },
    {
      type: 'done',
      status: 'SECOND_CONFIRMATION_REQUIRED',
      reply_id: 'b',
      cart: highCart,
      expires_at,
    },
  );
  await screen.findByRole('button', { name: /Confirm again · ₹2,100/ });
  expect(post).toHaveBeenCalledTimes(2);
  await user.click(screen.getByRole('button', { name: 'Decline' }));
  expect(post.mock.calls[2][0].body).toBe(
    JSON.stringify({ message: 'no', reply_to: 'b' }),
  );
  await chunk(
    { type: 'text', text: 'No order placed' },
    { type: 'done', status: 'DECLINED' },
  );
  await screen.findByText('No order placed');
  expect(screen.queryByRole('group', { name: 'Checkout approval' })).toBeNull();
});

it('locks stale and expired previews and uses the precise cart item for changes', async () => {
  const { cart, post, chunk, send } = setup();
  const current = {
    ...highCart,
    total: 200,
    items: [{ ...highCart.items[0], quantity: 2, subtotal: 200 }],
  };
  cart.mockImplementation(() => Response.json(current));
  await send('checkout');
  await chunk(
    { type: 'text', text: 'Review your order' },
    {
      type: 'done',
      status: 'PREVIEW',
      reply_id: 'old',
      cart: current,
      expires_at,
    },
  );
  await screen.findByRole('button', { name: /Place order · ₹200/ });
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Increase Dosa' }));
  expect(post.mock.calls[1][0].body).toBe(
    JSON.stringify({ message: 'Set D0558 to 3' }),
  );
  expect(screen.queryByRole('button', { name: /Place order/ })).toBeNull();
  await chunk(
    { type: 'text', text: 'Expired' },
    {
      type: 'done',
      status: 'PREVIEW',
      reply_id: 'expired',
      cart: current,
      expires_at: '2000-01-01T00:00:00Z',
    },
  );
  await screen.findByText(/Past preview/);
  expect(screen.queryByRole('button', { name: /Place order/ })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Remove Dosa' }));
  expect(post.mock.calls[2][0].body).toBe(
    JSON.stringify({ message: 'Remove D0558' }),
  );
  await chunk(
    { type: 'text', text: 'Cart cleared' },
    { type: 'done', status: 'CART' },
  );
});

it('discards an interrupted reply, checks history and never automatically retries', async () => {
  const { post, send, chunk, close, history } = setup();
  await send('Get the first one');
  await chunk({ type: 'text', text: 'Partial preview' });
  await screen.findByText('Partial preview');
  await close();
  await screen.findByText(/Connection interrupted/);
  expect(screen.getByText('Reference synthetic-reference')).toBeTruthy();
  expect(screen.queryByText('Partial preview')).toBeNull();
  expect(history).toHaveBeenCalledTimes(2);
  expect(post).toHaveBeenCalledTimes(1);
});

it('distinguishes a server outage from a signed-out session and never replays the request', async () => {
  const { send, post } = setup();
  post.mockReturnValueOnce(
    new Response('private details', { status: 503, headers }),
  );
  await send('Get the first one');
  await screen.findByText(/server couldn’t finish/);
  expect(screen.getByText('Reference synthetic-reference')).toBeTruthy();
  expect(screen.queryByText(/private details/)).toBeNull();
  expect(post).toHaveBeenCalledTimes(1);
});

it('stops reading an unfinished stream when the shopper leaves', async () => {
  const { post, send, chunk } = setup();
  await send('Find a dosa');
  await chunk({ type: 'tool', name: 'search_restaurants' });
  await screen.findByText('Running');
  const signal = post.mock.calls[0][0].signal;
  expect(signal?.aborted).toBe(false);
  cleanup();
  expect(signal?.aborted).toBe(true);
});

it('shows tool failures and a safe provider error without replaying a historical approval', async () => {
  const { post, send, chunk } = setup([
    { message: 'checkout', reply: 'Old preview', status: 'PREVIEW', trace: [] },
  ]);
  await screen.findByText('Old preview');
  await send('yes');
  expect(post.mock.calls[0][0].body).toBe(JSON.stringify({ message: 'yes' }));
  await chunk(
    { type: 'tool', name: 'preview_order' },
    { type: 'tool', name: 'preview_order', ok: false },
  );
  await screen.findByText('Failed');
  await chunk({ type: 'error', code: 'GEMINI_RATE_LIMITED' });
  await screen.findByText(/Genie is busy/);
  expect(post).toHaveBeenCalledTimes(1);
});

it('shows the live queue countdown and resumes the same turn without posting again', async () => {
  const { send, chunk, post } = setup();
  await send('Recommend something');
  await chunk(
    { type: 'start' },
    { type: 'progress', state: 'minute', seconds: 24 },
  );
  await screen.findByText(/Minute limit reached/);
  expect(screen.getByText('24s')).toBeTruthy();
  await chunk(
    { type: 'progress', state: 'running' },
    { type: 'text', text: 'Ready now.' },
    { type: 'done', status: 'CHAT' },
  );
  await screen.findByText('Ready now.');
  expect(screen.queryByText(/Minute limit reached/)).toBeNull();
  expect(post).toHaveBeenCalledTimes(1);
});

it('explains access failures and shows a safe support reference', async () => {
  const { send, chunk, post } = setup();
  await send('Find something crispy');
  await chunk({
    type: 'error',
    code: 'GEMINI_REJECTED',
    message: 'private detail',
  });
  await screen.findByText(/can’t access the AI service/);
  expect(screen.queryByText(/private detail/)).toBeNull();
  await screen.findByText('Reference synthetic-reference');
  expect(post).toHaveBeenCalledTimes(1);
});

it('waits after an account guard rejection and sends the unprocessed message once', async () => {
  const { post, send, chunk } = setup();
  post.mockReturnValueOnce(
    new Response(null, {
      status: 429,
      headers: { 'Retry-After': '1', 'X-Chat-Rejected': 'before-turn' },
    }),
  );
  await send('Find a dosa');
  await screen.findByText(/Chat limit reached/);
  expect(post).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(post).toHaveBeenCalledTimes(2), { timeout: 2500 });
  expect(post.mock.calls[0][0].body).toEqual(post.mock.calls[1][0].body);
  await chunk(
    { type: 'text', text: 'Done.' },
    { type: 'done', status: 'CHAT' },
  );
  await screen.findByText('Done.');
});

it('never automatically resends an approval after a rate limit', async () => {
  const { post, send, chunk, cart } = setup();
  cart.mockImplementation(() => Response.json(highCart));
  await send('checkout');
  await chunk(
    { type: 'text', text: 'Review order' },
    {
      type: 'done',
      status: 'PREVIEW',
      cart: highCart,
      expires_at,
      reply_id: 'abc',
    },
  );
  const approve = await screen.findByRole('button', { name: /Continue ·/ });
  post.mockReturnValueOnce(
    new Response(null, {
      status: 429,
      headers: { 'Retry-After': '1', 'X-Chat-Rejected': 'before-turn' },
    }),
  );
  await userEvent.click(approve);
  await screen.findByText(/review the cart again/i);
  expect(post).toHaveBeenCalledTimes(2);
});
it('shows the explanation and a replacement action instead of adding the proposed swap', async () => {
  const { post, send, chunk } = setup();
  await send('no');
  await chunk(
    { type: 'text', text: '₹23 remaining. Replace it?\nRogan Josh' },
    {
      type: 'done',
      status: 'CLARIFY',
      dishes: [
        {
          id: 'D0005',
          name: 'Rogan Josh',
          price: 180,
          restaurant_name: 'Kitchen',
          restaurant_id: 'R001',
          allergens: [],
          veg_type: 'nonveg',
          spice_level: 2,
          rating: 4.5,
          eta_minutes: 23,
        },
      ],
    },
  );
  await screen.findByText(/₹23 remaining/);
  expect(screen.queryByRole('button', { name: /Add 1 ×/ })).toBeNull();
  await userEvent.click(
    await screen.findByRole('button', { name: 'Replace item' }),
  );
  expect(post.mock.calls[1][0].body).toEqual(
    JSON.stringify({ message: 'first one' }),
  );
});
