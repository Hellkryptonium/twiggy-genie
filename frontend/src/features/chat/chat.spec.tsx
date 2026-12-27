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
  const recent = vi.fn((_init: RequestInit) => Response.json({ orders: [] }));
  const history = vi.fn((init?: RequestInit) =>
    init?.method === 'DELETE'
      ? new Response(null, { status: 204 })
      : Response.json({ turns, pending: { reply_id: 'previous' } }),
  );
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (url === '/api/auth/get-session') return Response.json(shopper);
    if (url === '/api/profile') return Response.json(savedProfile);
    if (url === '/api/cart') return cart();
    if (url === '/api/orders') return recent(init);
    if (url === '/api/genie/history') return history(init);
    if (url === '/api/genie/chat') return post(init);
    return Response.json({ status: 'ok' });
  });
  const user = userEvent.setup();
  openPage();
  return {
    cart,
    recent,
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

const receipt = {
  order_id: 'abc',
  placed_at: '2026-01-01T20:00:00.000Z',
  restaurant_name: 'Royal Point',
  status: 'ACCEPTED',
  group: true,
  total: 572,
  items: [{ name: 'Idli', quantity: 2, subtotal: 572 }],
};

it('reads receipts only on demand and closes the selected tracker with the panel', async () => {
  const streams = mockTracking();
  const { recent, post } = setup();
  const toggle = await screen.findByRole('button', { name: 'Recent orders' });
  expect(recent).not.toHaveBeenCalled();
  recent.mockReturnValueOnce(
    Response.json({
      orders: [
        receipt,
        { ...receipt, group: false, order_id: 'def', status: 'CANCELLED' },
      ],
    }),
  );
  await userEvent.click(toggle);
  await screen.findByText(/Group order ·/);
  expect(recent.mock.calls[0][0].headers).toEqual({
    'X-Profile-Id': savedProfile.id,
  });
  expect(screen.getAllByText(/2 Jan 2026.*1:30.*IST/)).toHaveLength(2);
  expect(screen.getAllByText('2 × Idli')).toHaveLength(2);
  expect(screen.getByText(/Order cancelled · #def/)).toBeTruthy();
  expect(streams).toHaveLength(0);
  await userEvent.click(screen.getByRole('button', { name: 'Track order' }));
  expect(streams[0].url).toBe('/api/orders/abc/events');
  streams[0].update('PREPARING');
  await screen.findByText('Preparing your food');
  expect(
    screen.queryByRole('button', { name: /Cancel group order/ }),
  ).toBeNull();
  await userEvent.click(toggle);
  expect(streams[0].close).toHaveBeenCalled();
  await userEvent.click(toggle);
  await screen.findByText(/will appear here after checkout/);
  expect(recent).toHaveBeenCalledTimes(2);
  expect(post).not.toHaveBeenCalled();
});

it('offers a safe read retry with the request reference and keeps chat available', async () => {
  const { recent, post } = setup();
  recent.mockReturnValueOnce(
    new Response('Private error', { status: 503, headers }),
  );
  await userEvent.click(
    await screen.findByRole('button', { name: 'Recent orders' }),
  );
  await screen.findByText(/Couldn’t load recent orders.*synthetic-reference/);
  expect(screen.queryByText(/Private error/)).toBeNull();
  expect(screen.getByRole('textbox')).toHaveProperty('disabled', false);
  await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await screen.findByText(/will appear here after checkout/);
  expect(recent).toHaveBeenCalledTimes(2);
  expect(post).not.toHaveBeenCalled();
});

it('recovers a malformed receipt on refresh and never tracks a finished delivery', async () => {
  const { recent, post } = setup();
  recent
    .mockReturnValueOnce(Response.json({ orders: [receipt] }))
    .mockReturnValueOnce(
      Response.json({ orders: [{ ...receipt, placed_at: 'invalid' }] }),
    )
    .mockReturnValueOnce(
      Response.json({ orders: [{ ...receipt, status: 'DELIVERED' }] }),
    );
  await userEvent.click(
    await screen.findByRole('button', { name: 'Recent orders' }),
  );
  await screen.findByText(/Restaurant accepted · #abc/);
  await userEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  await screen.findByText(/Couldn’t load recent orders/);
  await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await screen.findByText(/Delivered · #abc/);
  expect(screen.queryByRole('button', { name: 'Track order' })).toBeNull();
  expect(post).not.toHaveBeenCalled();
});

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

it('offers a fresh tracking connection after a malformed update', async () => {
  const streams = mockTracking();
  const { post } = setup([
    {
      status: 'PLACED',
      order_id: 'abc',
      message: 'yes',
      reply: 'Order placed.',
    },
  ]);
  await waitFor(() => expect(streams).toHaveLength(1));
  act(() => streams[0].onmessage?.({ data: 'broken event' }));
  expect(streams[0].close).toHaveBeenCalled();
  await userEvent.click(
    await screen.findByRole('button', { name: 'Retry tracking' }),
  );
  streams[1].update('DELIVERED');
  await screen.findByText('Delivered');
  expect(post).not.toHaveBeenCalled();
});

function microphone(api = 'SpeechRecognition') {
  const sessions: Recognition[] = [];
  class Recognition {
    lang = '';
    onresult?: (event: object) => void;
    onerror?: (event: object) => void;
    onend?: () => void;
    start() {
      sessions.push(this);
    }
    abort = vi.fn();
    hear(transcript: string, isFinal = true) {
      act(() => this.onresult?.({ results: [{ isFinal, 0: { transcript } }] }));
    }
  }
  vi.stubGlobal(api, Recognition);
  return async () => {
    await userEvent
      .setup()
      .click(await screen.findByRole('button', { name: 'Speak' }));
    return sessions.at(-1)!;
  };
}

it('keeps dictated yes out of both checkout prompts until the shopper types or clicks', async () => {
  const start = microphone();
  const { post, send, cart, chunk } = setup();
  cart.mockImplementation(() => Response.json(highCart));
  const user = userEvent.setup();
  await send('checkout');
  for (const [id, status, label] of [
    ['first', 'PREVIEW', /Continue · ₹2,100/],
    ['second', 'SECOND_CONFIRMATION_REQUIRED', /Confirm again · ₹2,100/],
  ] as const) {
    await chunk(
      { type: 'text', text: 'Review ₹2,100' },
      { type: 'done', status, reply_id: id, expires_at, cart: highCart },
    );
    const approve = await screen.findByRole('button', { name: label });
    const mic = await start();
    mic.hear('Yes.');
    const draft = screen.getByRole('textbox');
    expect(draft).toHaveProperty('value', 'Yes.');
    const before = post.mock.calls.length;
    await user.click(screen.getByRole('button', { name: 'Send' }));
    await user.type(draft, '{Backspace}{Enter}');
    expect(screen.getByText(/type “yes”/i)).toBeTruthy();
    expect(post).toHaveBeenCalledTimes(before);
    if (id === 'first') {
      await user.clear(draft);
      await send('yes');
    } else await user.click(approve);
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

it('appends only a final transcript and waits for a reviewed draft to be sent', async () => {
  const start = microphone('webkitSpeechRecognition');
  const { post } = setup();
  const user = userEvent.setup();
  const field = await screen.findByRole('textbox');
  await user.type(field, 'Find');
  const mic = await start();
  expect(mic.lang).toBe('en-IN');
  mic.hear('something', false);
  expect(field).toHaveProperty('value', 'Find');
  mic.hear('a dosa');
  mic.hear('duplicate');
  expect(field).toHaveProperty('value', 'Find a dosa');
  expect(post).not.toHaveBeenCalled();
  await user.type(field, ' under 300{Enter}');
  expect(post.mock.calls[0][0].body).toBe(
    JSON.stringify({ message: 'Find a dosa under 300' }),
  );
});

it('preserves typing on denial, cancellation, silent sessions and late results', async () => {
  const start = microphone();
  const { post } = setup();
  const user = userEvent.setup();
  const field = await screen.findByRole('textbox');
  await user.type(field, 'Find a');
  const denied = await start();
  act(() => denied.onerror?.({ error: 'not-allowed' }));
  expect(screen.getByText(/Microphone access denied/)).toBeTruthy();
  const silent = await start();
  act(() => silent.onend?.());
  expect(screen.getByText(/No speech detected/)).toBeTruthy();
  const cancelled = await start();
  await user.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(cancelled.abort).toHaveBeenCalledOnce();
  const listening = await start();
  cancelled.hear('stale');
  expect(screen.getByText(/Listening…/)).toBeTruthy();
  await user.type(field, ' dosa');
  expect(listening.abort).toHaveBeenCalledOnce();
  listening.hear('order this');
  expect(field).toHaveProperty('value', 'Find a dosa');
  expect(post).not.toHaveBeenCalled();
  const long = await start();
  long.hear('a'.repeat(1001));
  expect(screen.getByText(/exceed 1,000/)).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Send' }));
  expect(post.mock.calls[0][0].body).toBe(
    JSON.stringify({ message: 'Find a dosa' }),
  );
});

function mockPlayback() {
  class Utterance {
    text: string;
    constructor(text: string) {
      this.text = text;
    }
  }
  const speaker = {
    getVoices: vi.fn<() => { lang: string; localService: boolean }[]>(() => []),
    speak: vi.fn<(value: SpeechSynthesisUtterance) => void>(),
    cancel: vi.fn(),
  };
  vi.stubGlobal('speechSynthesis', speaker);
  vi.stubGlobal('SpeechSynthesisUtterance', Utterance);
  return speaker;
}

it('can listen without recognition and prefers Indian English when available', async () => {
  const speaker = mockPlayback();
  const local = { lang: 'en-GB', localService: true };
  speaker.getVoices.mockReturnValue([local]);
  const { post } = setup([
    { message: 'Thanks', reply: 'Glad to help.', trace: [], status: 'CHAT' },
  ]);
  const user = userEvent.setup();
  const listen = await screen.findByRole('button', { name: 'Listen' });
  expect(screen.queryByRole('button', { name: 'Speak' })).toBeNull();
  await user.click(listen);
  const first = speaker.speak.mock.calls[0][0];
  expect(first.voice).toBe(local);
  await act(() => first.onend?.(new Event('end') as SpeechSynthesisEvent));
  const india = { lang: 'en-IN', localService: true };
  speaker.getVoices.mockReturnValue([local, india]);
  await user.click(screen.getByRole('button', { name: 'Listen' }));
  expect(speaker.speak.mock.calls[1][0].voice).toBe(india);
  expect(post).not.toHaveBeenCalled();
});

it('reads completed cards in order, stops before dictation and ignores stale playback events', async () => {
  const start = microphone();
  const speaker = mockPlayback();
  const { send, chunk, post } = setup();
  await send('Show a meal');
  await chunk({ type: 'text', text: 'Here are some picks.\nFirst\nSecond' });
  await screen.findByText(/Here are some picks/);
  expect(screen.queryByRole('button', { name: 'Listen' })).toBeNull();
  const dish = {
    name: 'Dosa',
    id: 'D0001',
    price: 200,
    quantity: 2,
    eta_minutes: 23,
    restaurant_name: 'Kitchen',
    rating: 4.5,
    allergens: ['peanut'],
    veg_type: 'veg',
  };
  await chunk({
    type: 'done',
    status: 'MATCHES',
    dishes: [
      dish,
      { ...dish, name: 'Idli', id: 'D0002', quantity: 1, allergens: [] },
    ],
  });
  const user = userEvent.setup();
  const listen = await screen.findByRole('button', { name: 'Listen' });
  expect(speaker.speak).not.toHaveBeenCalled();
  await user.click(listen);
  const first = speaker.speak.mock.calls[0][0];
  expect(first.lang).toBe('en-IN');
  expect(first.text).toMatch(
    /Here are some picks.*Option 1.*2 portions of Dosa from Kitchen.*400 rupees.*23 minutes.*Peanuts.*Option 2.*Idli.*200 rupees/,
  );
  expect(first.text).not.toMatch(/Show a meal|D0001|First|Second/);
  await user.click(screen.getByRole('button', { name: 'Stop' }));
  expect(speaker.cancel).toHaveBeenCalledOnce();
  await user.click(listen);
  await act(() =>
    first.onerror?.(new Event('error') as SpeechSynthesisErrorEvent),
  );
  expect(screen.queryByText(/Playback unavailable/)).toBeNull();
  const mic = await start();
  expect(speaker.cancel).toHaveBeenCalledTimes(2);
  expect(listen).toHaveProperty('disabled', true);
  cleanup();
  expect(mic.abort).toHaveBeenCalledOnce();
  mic.hear('yes');
  expect(post).toHaveBeenCalledOnce();
});

it('reads only a current preview and falls back to visible text on playback failure', async () => {
  const speaker = mockPlayback();
  const { cart, send, chunk, post } = setup([
    { message: 'checkout', reply: 'Old preview', status: 'PREVIEW', trace: [] },
  ]);
  await screen.findByText(/Past preview/);
  expect(screen.queryByRole('button', { name: 'Speak' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Listen' })).toBeNull();
  cart.mockImplementation(() => Response.json(highCart));
  await send('checkout');
  await chunk(
    {
      type: 'text',
      text: 'Total ₹2,100 · 25 min\nReply yes to place this order.',
    },
    {
      type: 'done',
      status: 'PREVIEW',
      cart: highCart,
      reply_id: 'first',
      expires_at,
    },
  );
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: 'Listen' }));
  const audio = speaker.speak.mock.calls[0][0];
  expect(audio.text).toContain('Total 2100 rupees. 25 minutes');
  expect(audio.text).toContain('Type yes');
  await act(() =>
    audio.onerror?.(new Event('error') as SpeechSynthesisErrorEvent),
  );
  expect(screen.getByText(/Playback unavailable/)).toBeTruthy();
  expect(screen.getByText(/Total ₹2,100/)).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Listen' }));
  cleanup();
  expect(speaker.cancel).toHaveBeenCalledOnce();
  expect(post).toHaveBeenCalledOnce();
});

it('keeps a pasted approval out of the chat when voice APIs are absent', async () => {
  const { post, send, chunk, cart } = setup();
  cart.mockImplementation(() => Response.json(highCart));
  const user = userEvent.setup();
  await send('checkout');
  await chunk(
    { type: 'text', text: 'Review the cart' },
    {
      type: 'done',
      status: 'PREVIEW',
      cart: highCart,
      reply_id: 'first',
      expires_at,
    },
  );
  await screen.findByRole('button', { name: /Continue · ₹2,100/ });
  expect(screen.queryByRole('button', { name: 'Listen' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Speak' })).toBeNull();
  await user.click(screen.getByRole('textbox'));
  await user.paste('YES!');
  await user.keyboard('{Enter}');
  expect(screen.getByRole('button', { name: 'Send' })).toHaveProperty(
    'disabled',
    true,
  );
  expect(post).toHaveBeenCalledOnce();
  await user.click(screen.getByRole('button', { name: 'Decline' }));
  expect(post.mock.calls[1][0].body).toBe(
    JSON.stringify({ message: 'no', reply_to: 'first' }),
  );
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

it('offers Show more on a restored comparison without repeating the cards', async () => {
  const { post } = setup([
    {
      message: 'Which of those is better value?',
      status: 'CLARIFY',
      reply: 'Option 2 cost the least.',
      can_show_more: true,
    },
  ]);
  await screen.findByText('Option 2 cost the least.');
  await userEvent.click(screen.getByRole('button', { name: 'Show more' }));
  expect(post.mock.calls[0][0].body).toBe(
    JSON.stringify({ message: 'Show more' }),
  );
  expect(screen.queryByRole('button', { name: 'Replace item' })).toBeNull();
});

it('offers Show more only on the latest eligible cards, including after reload', async () => {
  const dish = {
    id: 'D1',
    name: 'Dosa',
    price: 200,
    veg_type: 'veg',
    spice_level: 2,
    allergens: [],
    rating: 4,
    eta_minutes: 25,
  };
  const { post, chunk } = setup([
    {
      message: 'Find a dosa',
      status: 'MATCHES',
      reply: 'Dosa',
      dishes: [dish],
      can_show_more: true,
    },
  ]);
  const user = userEvent.setup();
  const button = () => screen.findByRole('button', { name: 'Show more' });
  await user.click(await button());
  expect(post.mock.calls[0][0].body).toBe(
    JSON.stringify({ message: 'Show more' }),
  );
  await chunk(
    { type: 'text', text: 'Dosa (Large)' },
    {
      type: 'done',
      status: 'MATCHES',
      dishes: [{ ...dish, id: 'D2', name: 'Dosa (Large)' }],
      can_show_more: true,
    },
  );
  await screen.findByText('Dosa (Large)');
  await user.click(await button());
  await chunk(
    { type: 'text', text: 'Dosa (Special)' },
    {
      type: 'done',
      status: 'MATCHES',
      dishes: [{ ...dish, id: 'D3', name: 'Dosa (Special)' }],
      can_show_more: false,
    },
  );
  await screen.findByText('Dosa (Special)');
  expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
  expect(screen.queryByRole('group', { name: 'Checkout approval' })).toBeNull();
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

it.each([
  [299, 600, 272, 'Chat limit ₹299', '₹27 left', true],
  [600, 500, 500, 'Budget ₹500', '₹0 left', true],
  [299, 600, 343, 'Chat limit ₹299', '₹44 over budget', false],
] as const)(
  'uses the tighter of chat %i and profile %i for a ₹%i cart',
  async (max, budget, total, label, balance, ready) => {
    const { cart, post } = setup([
      {
        message: 'checkout',
        reply: 'Review',
        status: 'PREVIEW',
        limits: { max },
      },
    ]);
    cart.mockImplementation(() =>
      Response.json({
        ...highCart,
        total,
        budget,
        items: [{ ...highCart.items[0], quantity: 1, subtotal: total }],
      }),
    );
    const toggle = await screen.findByRole('button', { name: /Your cart · 1/ });
    await waitFor(() => expect(toggle.textContent).toContain(balance));
    await userEvent.setup().click(toggle);
    expect(screen.getByText(label)).toBeTruthy();
    expect(screen.getByText(balance)).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Increase Dosa' }),
    ).toHaveProperty('disabled', true);
    expect(!!screen.queryByRole('button', { name: 'Review order' })).toBe(
      ready,
    );
    expect(
      screen.queryByRole('group', { name: 'Checkout approval' }),
    ).toBeNull();
    expect(post).not.toHaveBeenCalled();
  },
);

it('starts a new request without deleting old cards or sending an unfinished draft', async () => {
  const dish = {
    id: 'D1',
    name: 'Dosa',
    price: 272,
    veg_type: 'veg',
    spice_level: 4,
    allergens: [],
    rating: 4,
    eta_minutes: 25,
  };
  const { post, chunk, history } = setup([
    {
      message: 'Spicy under 300',
      reply: 'Dosa',
      status: 'MATCHES',
      limits: { max: 299, spicy: true },
      dishes: [dish],
    },
  ]);
  await screen.findByText('Spicy and within ₹299');
  expect(screen.getByText('Chat limit ₹299')).toBeTruthy();
  const user = userEvent.setup();
  await user.type(screen.getByLabelText('Your food request'), 'Maybe idli');
  await user.click(screen.getByRole('button', { name: 'Clear chat' }));
  const reset = screen.getByRole('button', { name: 'New chat' });
  await user.click(reset);
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
  expect(post.mock.calls[0][0].body).toBe(
    JSON.stringify({ message: 'New chat' }),
  );
  expect(screen.queryByRole('button', { name: 'Delete messages' })).toBeNull();
  expect(reset).toHaveProperty('disabled', true);
  expect(history.mock.calls.some(([init]) => init?.method === 'DELETE')).toBe(
    false,
  );
  await chunk(
    { type: 'text', text: 'Started again' },
    { type: 'done', status: 'RESET' },
  );
  await screen.findByText('Budget ₹500');
  expect(screen.getByLabelText('Your food request')).toHaveProperty(
    'value',
    'Maybe idli',
  );
  expect(screen.getByText('Spicy and within ₹299')).toBeTruthy();
  expect(screen.queryByText('Chat limit ₹299')).toBeNull();
});

it('compares portion totals and avoids claiming a winner on a tie', async () => {
  const dish = {
    name: 'Dosa',
    price: 150,
    quantity: 2,
    rating: 4.5,
    eta_minutes: 25,
    allergens: [],
    veg_type: 'veg',
    spice_level: 2,
  };
  const { send, chunk } = setup();
  await send('Suggestions');
  await chunk(
    { type: 'text', text: 'Suggestions' },
    {
      type: 'done',
      status: 'MATCHES',
      dishes: [
        { ...dish, id: 'D1' },
        { ...dish, id: 'D2', price: 250, quantity: 1 },
        { ...dish, id: 'D3', price: 200, eta_minutes: 21 },
      ],
    },
  );
  const low = await screen.findByText('Lowest price among these options');
  expect(low.closest('li')?.textContent).toContain('₹250');
  expect(
    screen.getByText('Shortest ETA among these options').closest('li')
      ?.textContent,
  ).toContain('₹400');
  expect(screen.queryByText(/Highest rated/)).toBeNull();
  await send('Within 30 minutes');
  await chunk(
    { type: 'text', text: 'More' },
    {
      type: 'done',
      status: 'MATCHES',
      limits: { maxEta: 30 },
      dishes: [{ ...dish, id: 'D4' }],
    },
  );
  await screen.findByText('Within your 30 min limit');
});

it('restores the usual explanation and selects the exact dish without approving it', async () => {
  const reason =
    'You picked this dish in 3 orders. Here’s the same quantity as last time at today’s price.';
  const { post } = setup([
    {
      message: 'My usual from Royal Point',
      reply:
        reason +
        '\n2 × Kung Pao Chicken from Royal Point 3 · ₹462 · 32 min · 4.8 rating',
      status: 'MATCHES',
      dishes: [
        {
          id: 'D0052',
          name: 'Kung Pao Chicken',
          restaurant_name: 'Royal Point 3',
          quantity: 2,
          price: 231,
          eta_minutes: 32,
          veg_type: 'nonveg',
          spice_level: 3,
          rating: 4.8,
          allergens: ['peanut', 'soy'],
        },
      ],
    },
  ]);
  expect(await screen.findByText(reason)).toBeTruthy();
  expect(screen.getByText('₹462')).toBeTruthy();
  expect(screen.queryByRole('group', { name: 'Checkout approval' })).toBeNull();
  expect(post).not.toHaveBeenCalled();
  await userEvent.setup().click(
    screen.getByRole('button', {
      name: 'Add 2 × Kung Pao Chicken from Royal Point 3',
    }),
  );
  expect(post.mock.calls[0][0].body).toBe(
    JSON.stringify({ message: 'Add D0052' }),
  );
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

it('confirms clearing the thread and keeps the current cart', async () => {
  const { history, cart } = setup([
    { message: 'Earlier search', reply: 'Found this', trace: [] },
  ]);
  cart.mockImplementation(() => Response.json(highCart));
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: 'Clear chat' }));
  await user.click(screen.getByRole('button', { name: 'Keep chat' }));
  expect(screen.getByText('Earlier search')).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Clear chat' }));
  await user.click(screen.getByRole('button', { name: 'Delete messages' }));
  await waitFor(() => expect(screen.queryByText('Earlier search')).toBeNull());
  expect(history.mock.calls.at(-1)?.[0]).toMatchObject({
    method: 'DELETE',
    headers: { 'X-Profile-Id': savedProfile.id },
  });
  expect(screen.getByRole('button', { name: 'Review order' })).toBeTruthy();
});

it('binds the cart button to the same active approval and retires both buttons', async () => {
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
      reply_id: 'from-cart',
      cart: current,
      expires_at,
    },
  );
  const button = await screen.findByRole('button', {
    name: /Place order from cart/,
  });
  await waitFor(() => expect(button).toHaveProperty('disabled', false));
  await userEvent.setup().click(button);
  expect(post.mock.calls.at(-1)?.[0].body).toBe(
    JSON.stringify({ message: 'yes', reply_to: 'from-cart' }),
  );
  expect(screen.queryByRole('button', { name: /Place order/ })).toBeNull();
  await chunk(
    { type: 'text', text: 'Preview expired' },
    { type: 'done', status: 'STALE' },
  );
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

it('drops an offline approval without throwing away the loaded chat, cart or receipts', async () => {
  const { post, cart, history, recent, send, chunk } = setup();
  cart.mockImplementation(() => Response.json(highCart));
  await send('checkout');
  await chunk(
    { type: 'text', text: 'Review order' },
    {
      type: 'done',
      status: 'PREVIEW',
      cart: highCart,
      expires_at,
      reply_id: 'one',
    },
  );
  const approve = await screen.findByRole('button', { name: /Continue ·/ });
  await userEvent.click(screen.getByRole('button', { name: 'Recent orders' }));
  await screen.findByText(/will appear here after checkout/);
  const reads = cart.mock.calls.length;
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  try {
    await userEvent.click(approve);
    await screen.findByText(/Nothing was sent/);
  } finally {
    online.mockRestore();
  }
  expect(history).toHaveBeenCalledTimes(1);
  expect(cart).toHaveBeenCalledTimes(reads);
  expect(recent).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('group', { name: 'Checkout approval' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Review order' })).toHaveProperty(
    'disabled',
    false,
  );
});

it.each([
  ['PREVIEW', /Continue ·/, /first approval alone.*Review order/i],
  [
    'SECOND_CONFIRMATION_REQUIRED',
    /Confirm again ·/,
    /couldn’t confirm whether your order went through.*Recent orders/,
  ],
])(
  'checks history without resending yes when the reply to %s is lost',
  async (status, button, message) => {
    const { post, cart, history, recent, send, chunk, close } = setup();
    cart.mockImplementation(() => Response.json(highCart));
    await send('checkout');
    await chunk(
      { type: 'text', text: 'Review order' },
      {
        type: 'done',
        status,
        cart: highCart,
        expires_at,
        reply_id: 'one',
      },
    );
    await userEvent.click(
      await screen.findByRole('button', { name: 'Recent orders' }),
    );
    await screen.findByText(/will appear here after checkout/);
    await userEvent.click(await screen.findByRole('button', { name: button }));
    await close();
    await screen.findByText(message);
    await waitFor(() => expect(recent).toHaveBeenCalledTimes(2));
    expect(history).toHaveBeenCalledTimes(2);
    expect(
      screen.queryByRole('group', { name: 'Checkout approval' }),
    ).toBeNull();
    expect(post.mock.calls[1][0].body).toBe(
      JSON.stringify({ message: 'yes', reply_to: 'one' }),
    );
    expect(post).toHaveBeenCalledTimes(2);
  },
);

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
