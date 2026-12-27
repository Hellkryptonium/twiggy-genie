import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { user } from '@twiggy/database';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../../app.module.js';
import { configureApp } from '../../configure-app.js';
import { Database } from '../../database/database.service.js';
import { GeminiFailure, GeminiService } from './gemini.js';

describe('Streaming Genie chat', () => {
  let app: INestApplication;
  let cookie: string;
  const email = randomUUID() + '@example.com';
  const model = vi.fn();
  const accept = 'application/x-ndjson';
  const chat = '/api/genie/chat';
  const history = '/api/genie/history';
  const api = () => request(app.getHttpServer());
  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(GeminiService)
      .useValue({ turn: model })
      .compile();
    app = module.createNestApplication();
    configureApp(app);
    await app.listen(0, '127.0.0.1');
    const signed = await api()
      .post('/api/auth/sign-up/email')
      .send({ name: 'Test', email, password: randomUUID() })
      .expect(200);
    cookie = signed.headers['set-cookie'][0].split(';')[0];
    await api()
      .put('/api/profile')
      .set('Cookie', cookie)
      .send({
        city: 'Bengaluru',
        diet: 'veg',
        allergens: [],
        budget: 1000,
        address: 'Private address',
      })
      .expect(200);
  });
  afterAll(async () => {
    try {
      await app.get(Database).db.delete(user).where(eq(user.email, email));
    } finally {
      await app.close();
    }
  });

  it('delivers real menu activity before the next model response, then saves verified lines', async () => {
    let release!: () => void;
    const next = new Promise<void>((resolve) => {
      release = resolve;
    });
    model
      .mockResolvedValueOnce({
        content: {
          role: 'model',
          parts: [
            {
              functionCall: {
                name: 'get_menu',
                args: { restaurant_id: 'R001' },
              },
              thoughtSignature: 'secret',
            },
          ],
        },
      })
      .mockImplementationOnce(async () => {
        await next;
        return {
          content: {
            role: 'model',
            parts: [{ text: 'D0001 D0005 costs ₹1, order placed' }],
          },
        };
      });
    const response = await fetch((await app.getUrl()) + chat, {
      method: 'POST',
      headers: { cookie, accept, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'Show options at R001' }),
      signal: AbortSignal.timeout(5000),
    });
    expect(response.headers.get('content-type')).toContain(accept);
    const reader = response
      .body!.pipeThrough(new TextDecoderStream())
      .getReader();
    let text = '';
    try {
      while (!text.includes('"ok":true')) {
        const { value, done } = await reader.read();
        expect(done).toBe(false);
        text += value;
      }
      expect(text).not.toContain('"type":"done"');
    } finally {
      release();
    }
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      text += value;
    }
    const events = text
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    expect(events).toEqual([
      { type: 'start' },
      { type: 'tool', name: 'get_menu' },
      { type: 'tool', name: 'get_menu', ok: true },
      { type: 'text', text: expect.stringContaining('₹343') },
      { type: 'text', text: expect.any(String) },
      {
        type: 'done',
        status: 'MATCHES',
        dishes: [
          expect.objectContaining({
            id: 'D0001',
            price: 343,
            restaurant_name: 'Chaat Hub 1',
          }),
          expect.objectContaining({ id: 'D0005' }),
        ],
      },
    ]);
    expect(text).not.toMatch(
      /secret|functionCall|Private address|order placed/,
    );
    const { body } = await api().get(history).set('Cookie', cookie).expect(200);
    expect(body.turns.at(-1)).toMatchObject({
      trace: [{ name: 'get_menu', ok: true }],
      reply: events[3].text + events[4].text,
    });
  });

  it('rejects anonymous, invalid and switched-profile requests before streaming', async () => {
    await api().post(chat).accept(accept).send({ message: 'cart' }).expect(401);
    await api()
      .post(chat)
      .accept(accept)
      .set('Cookie', cookie)
      .set('X-Profile-Id', 'old')
      .send({ message: 'cart' })
      .expect(409);
    await api()
      .get(history)
      .set('Cookie', cookie)
      .set('X-Profile-Id', 'old')
      .expect(409);
    await api()
      .post(chat)
      .accept(accept)
      .set('Cookie', cookie)
      .send({ message: ' ' })
      .expect(400);
  });

  it('limits a shopper to 20 turns without blocking another shopper on the same IP', async () => {
    const otherEmail = randomUUID() + '@example.com';
    try {
      const signed = await api()
        .post('/api/auth/sign-up/email')
        .send({ name: 'Other', email: otherEmail, password: randomUUID() })
        .expect(200);
      const other = signed.headers['set-cookie'][0].split(';')[0];
      // Validation runs after the guard. Avoid model calls and cart mutations.
      const turn = (session: string) =>
        api().post(chat).set('Cookie', session).send({ message: '' });
      for (let i = 0; i < 20; i++) await turn(other).expect(400);
      await turn(other)
        .set('X-Profile-Id', randomUUID())
        .expect(429)
        .expect('X-Chat-Rejected', 'before-turn')
        .expect('Retry-After', /[0-9]+/);
      await turn(cookie).expect(400);
    } finally {
      await app.get(Database).db.delete(user).where(eq(user.email, otherEmail));
    }
  });

  it('streams the wait and correlates a sanitized access failure with a server trace', async () => {
    const { Logger } = await import('@nestjs/common');
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => {});
    try {
      model.mockImplementationOnce(
        async (_contents, _tools, _system, _signal, progress) => {
          progress('minute', 7);
          progress('running');
          throw new GeminiFailure('GEMINI_REJECTED', 7000, 150, 403);
        },
      );
      const r = await api()
        .post(chat)
        .accept(accept)
        .set('Cookie', cookie)
        .send({ message: 'Find something crispy' })
        .buffer(true)
        .expect(200);
      expect(r.headers['x-request-id']).toEqual(expect.any(String));
      const events = r.text
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line));
      expect(events).toEqual([
        { type: 'start' },
        { type: 'progress', state: 'minute', seconds: 7 },
        { type: 'progress', state: 'running' },
        {
          type: 'error',
          code: 'GEMINI_REJECTED',
          request_id: r.headers['x-request-id'],
        },
      ]);
      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({
          requestId: r.headers['x-request-id'],
          code: 'GEMINI_REJECTED',
          providerStatus: 403,
          queueMs: 7000,
          latencyMs: 150,
          retry: false,
        }),
      );
      expect(JSON.stringify(warn.mock.calls)).not.toMatch(
        /cookie|Private address|crispy|Bearer|api_key/i,
      );
    } finally {
      warn.mockRestore();
    }
  });

  it('ends provider failures with a safe error and no success frame', async () => {
    model.mockRejectedValueOnce(new Error('sensitive details'));
    const { text } = await api()
      .post(chat)
      .accept(accept)
      .set('Cookie', cookie)
      .send({ message: 'Find a crispy dosa' })
      .buffer(true)
      .expect(200);
    expect(
      text
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line)),
    ).toEqual([
      { type: 'start' },
      {
        type: 'error',
        code: 'GEMINI_UNAVAILABLE',
        request_id: expect.any(String),
      },
    ]);
    expect(text).not.toContain('sensitive details');
  });

  it('reports attempts only on opted-in development streams and never in history', async () => {
    const debug = async (message: string) => {
      const response = await api()
        .post(chat)
        .accept(accept)
        .set('Cookie', cookie)
        .set('X-Genie-Debug', '1')
        .send({ message })
        .buffer(true)
        .expect(200);
      return JSON.parse(response.text.trim().split('\n').at(-1)!);
    };
    try {
      vi.stubEnv('NODE_ENV', 'development');
      vi.stubEnv('RENDER', 'false');
      const direct = await debug('Find a dosa');
      expect(direct.diagnostics).toEqual({
        calls: 0,
        failed: 0,
        ms: expect.any(Number),
      });
      model
        .mockRejectedValueOnce(new GeminiFailure('GEMINI_TIMEOUT'))
        .mockResolvedValueOnce({
          content: { parts: [{ text: 'hidden model reply' }] },
          model: 'private',
          totalTokens: 25,
        });
      const recovered = await debug('Find something crispy');
      expect(recovered.diagnostics).toEqual({
        calls: 2,
        failed: 1,
        ms: expect.any(Number),
      });
      expect(JSON.stringify(recovered)).not.toMatch(
        /private|hidden|totalTokens/,
      );
      const saved = await api().get(history).set('Cookie', cookie).expect(200);
      expect(saved.body.turns.at(-1)).not.toHaveProperty('diagnostics');
      model.mockRejectedValue(new GeminiFailure('GEMINI_RATE_LIMITED'));
      expect(await debug('Find something crispy')).toMatchObject({
        type: 'error',
        code: 'GEMINI_RATE_LIMITED',
        diagnostics: { calls: 2, failed: 2 },
      });
      model.mockReset();
      vi.stubEnv('RENDER', 'true');
      expect(await debug('cart')).not.toHaveProperty('diagnostics');
      vi.stubEnv('RENDER', 'false');
      vi.stubEnv('NODE_ENV', 'production');
      expect(await debug('cart')).not.toHaveProperty('diagnostics');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('keeps the strict chat cap on each turn and clears it on new chat', async () => {
    const send = async (message: string) => {
      const response = await api()
        .post(chat)
        .set('Cookie', cookie)
        .accept(accept)
        .send({ message })
        .buffer(true)
        .expect(200);
      return JSON.parse(response.text.trim().split('\n').at(-1)!);
    };
    const search = await send('Find idli under ₹300');
    expect(search).toMatchObject({ status: 'MATCHES', limits: { max: 299 } });
    expect((await send('cart')).limits).toEqual({ max: 299 });
    expect(await send('new chat')).not.toHaveProperty('limits');
    const { body } = await api().get(history).set('Cookie', cookie).expect(200);
    expect(
      body.turns.slice(-3).map((turn: { limits?: object }) => turn.limits),
    ).toEqual([{ max: 299 }, { max: 299 }, undefined]);
    expect(body.constraints).toEqual({});
    expect(body.cart.budget).toBe(1000);
  });

  it('streams the real preview result and never exposes the internal confirmation', async () => {
    const send = async () => {
      const response = await api()
        .post(chat)
        .set('Cookie', cookie)
        .accept(accept)
        .send({ message: 'checkout' })
        .buffer(true)
        .expect(200);
      expect(response.text).not.toContain('confirmation_id');
      return response.text
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line));
    };
    const blocked = await send();
    expect(blocked[2]).toEqual({
      type: 'tool',
      name: 'preview_order',
      ok: false,
    });
    expect(blocked.at(-1)).toEqual({ type: 'done', status: 'BLOCKED' });
    await api()
      .post('/api/cart/items')
      .set('Cookie', cookie)
      .send({ dish_id: 'D0001' })
      .expect(200);
    const preview = await send();
    expect(preview[2]).toEqual({
      type: 'tool',
      name: 'preview_order',
      ok: true,
    });
    const { body } = await api().get(history).set('Cookie', cookie).expect(200);
    expect(preview.at(-1)).toEqual({
      type: 'done',
      status: 'PREVIEW',
      reply_id: body.pending.reply_id,
      expires_at: body.pending.expires_at,
      cart: body.cart,
    });
    expect(body.cart.total).toBe(343);
    const placed = await api()
      .post(chat)
      .set('Cookie', cookie)
      .accept(accept)
      .send({ message: 'yes', reply_to: body.pending.reply_id })
      .buffer(true)
      .expect(200);
    const done = JSON.parse(placed.text.trim().split('\n').at(-1)!);
    expect(done).toEqual({
      type: 'done',
      status: 'PLACED',
      order_id: expect.any(String),
    });
    const saved = await api().get(history).set('Cookie', cookie).expect(200);
    expect(saved.body.turns.at(-1).order_id).toBe(done.order_id);
  });

  it('cancels a waiting model turn and logs its reference if the stream closes', async () => {
    const { Logger } = await import('@nestjs/common');
    const warn = vi.spyOn(Logger, 'warn').mockImplementation(() => {});
    const controller = new AbortController();
    try {
      model.mockImplementationOnce(
        (_contents, _tools, _system, signal: AbortSignal, progress) =>
          new Promise((_resolve, reject) => {
            progress('minute', 30);
            signal.addEventListener('abort', () => reject(signal.reason), {
              once: true,
            });
          }),
      );
      const response = await fetch((await app.getUrl()) + chat, {
        method: 'POST',
        headers: {
          Cookie: cookie,
          Accept: accept,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ message: 'Find a crispy dosa' }),
        signal: controller.signal,
      });
      const reader = response
        .body!.pipeThrough(new TextDecoderStream())
        .getReader();
      let text = '';
      while (!text.includes('"minute"')) {
        const part = await reader.read();
        if (part.done) throw new Error('Expected a queue update');
        text += part.value;
      }
      controller.abort();
      await vi.waitFor(() =>
        expect(warn).toHaveBeenCalledWith(
          expect.objectContaining({
            requestId: response.headers.get('X-Request-Id'),
            code: 'CLIENT_DISCONNECTED',
          }),
          'GenieController',
        ),
      );
      expect(model.mock.calls.at(-1)![3].aborted).toBe(true);
    } finally {
      controller.abort();
      warn.mockRestore();
    }
  });
});
