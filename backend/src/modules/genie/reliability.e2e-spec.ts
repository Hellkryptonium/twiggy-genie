import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { user } from '@twiggy/database';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../../app.module.js';
import { configureApp } from '../../configure-app.js';
import { Database } from '../../database/database.service.js';
import { GeminiFailure, GeminiService } from './gemini.js';

describe('Gemini failures during chat', () => {
  let app: INestApplication<App>;
  let web: ReturnType<typeof request.agent>;
  const email = randomUUID() + '@example.com';
  const model = vi.fn();
  const chat = (message: string, reply_to?: string) =>
    web.post('/api/genie/chat').send({ message, reply_to });
  const tool = (name: string, args: Record<string, unknown>) => ({
    content: { role: 'model', parts: [{ functionCall: { name, args } }] },
    model: 'test',
    latencyMs: 1,
  });
  const menu = tool('get_menu', { restaurant_id: 'R001' });
  const order = 'Order a Mysore Masala Dosa';
  const timeout = new GeminiFailure('GEMINI_TIMEOUT');

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(GeminiService)
      .useValue({ turn: model })
      .compile();
    app = mod.createNestApplication();
    configureApp(app);
    await app.init();
    web = request.agent(app.getHttpServer());
    await web
      .post('/api/auth/sign-up/email')
      .send({ name: 'Test', email, password: randomUUID() })
      .expect(200);
    await web
      .put('/api/profile')
      .send({
        city: 'Bengaluru',
        diet: 'veg',
        budget: 1000,
        allergens: [],
        address: 'Test',
      })
      .expect(200);
  });
  beforeEach(async () => {
    model.mockReset();
    await chat('new chat').expect(200);
  });
  afterAll(async () => {
    try {
      await app.get(Database).db.delete(user).where(eq(user.email, email));
    } finally {
      await app.close();
    }
  });

  it('retries only the timed-out generation after a menu lookup and previews once', async () => {
    model
      .mockResolvedValueOnce(menu)
      .mockRejectedValueOnce(timeout)
      .mockResolvedValueOnce(
        tool('add_to_cart', { dish_id: 'D0001', quantity: 1 }),
      );
    const { body } = await chat(order).expect(200);
    expect(body.status).toBe('PREVIEW');
    expect(body.cart.items).toMatchObject([{ dish_id: 'D0001', quantity: 1 }]);
    expect(body.trace.map((t: { name: string }) => t.name)).toEqual([
      'view_cart',
      'get_menu',
      'add_to_cart',
      'preview_order',
    ]);
    expect(body.usage).toHaveLength(3);
    expect(body.usage[1].error).toBe('GEMINI_TIMEOUT');
    expect(model.mock.calls[2]).toEqual(model.mock.calls[1]);
    await web.delete('/api/cart/items/D0001').expect(200);
  });

  it('returns verified menu results when the retry fails without changing the cart', async () => {
    model
      .mockResolvedValueOnce(menu)
      .mockRejectedValueOnce(timeout)
      .mockRejectedValueOnce(timeout);
    const { body } = await chat(order).expect(200);
    expect(body.status).toBe('MATCHES');
    expect(body.dishes).toContainEqual(
      expect.objectContaining({ id: 'D0001' }),
    );
    expect(body.trace.map((t: { name: string }) => t.name)).toEqual([
      'view_cart',
      'get_menu',
    ]);
    expect((await web.get('/api/cart')).body.items).toEqual([]);
  });

  it('shares one retry across rounds and preserves verified results when it is spent', async () => {
    model
      .mockRejectedValueOnce(new GeminiFailure('GEMINI_UNAVAILABLE'))
      .mockResolvedValueOnce(menu)
      .mockRejectedValueOnce(timeout);
    const { body } = await chat(order).expect(200);
    expect(body.status).toBe('MATCHES');
    expect(body.dishes).toContainEqual(
      expect.objectContaining({ id: 'D0001' }),
    );
    expect(body.usage).toMatchObject([
      { error: 'GEMINI_UNAVAILABLE' },
      { model: 'test' },
      { error: 'GEMINI_TIMEOUT' },
    ]);
    expect(model).toHaveBeenCalledTimes(3);
    expect((await web.get('/api/cart')).body.items).toEqual([]);
  });

  it('limits a provider outage to two attempts and releases the active chat', async () => {
    model.mockRejectedValue(new GeminiFailure('GEMINI_UNAVAILABLE'));
    const { body } = await chat(order).expect(503);
    expect(body.code).toBe('GEMINI_UNAVAILABLE');
    expect(model).toHaveBeenCalledTimes(2);
    expect((await chat('cart').expect(200)).body.cart.items).toEqual([]);
  });

  it('does not start a retry after the chat deadline', async () => {
    const deadline = new AbortController();
    const original = AbortSignal.timeout.bind(AbortSignal);
    const clock = vi
      .spyOn(AbortSignal, 'timeout')
      .mockImplementation((ms) =>
        ms === 90_000 ? deadline.signal : original(ms),
      );
    try {
      model.mockImplementationOnce(async () => {
        deadline.abort();
        throw timeout;
      });
      const { body } = await chat(order).expect(504);
      expect(body.code).toBe('GEMINI_TIMEOUT');
      expect(model).toHaveBeenCalledTimes(1);
      expect((await web.get('/api/cart')).body.items).toEqual([]);
    } finally {
      clock.mockRestore();
    }
  });

  it('stops after repeated 429s, retires approval and keeps direct actions available', async () => {
    await web.post('/api/cart/items').send({ dish_id: 'D0001' }).expect(200);
    const preview = (await chat('checkout').expect(200)).body;
    model.mockRejectedValue(new GeminiFailure('GEMINI_RATE_LIMITED'));
    const { body } = await chat(order, preview.reply_id).expect(503);
    expect(body).toMatchObject({
      code: 'GEMINI_RATE_LIMITED',
      retry_after_seconds: 15,
      usage: [
        { error: 'GEMINI_RATE_LIMITED' },
        { error: 'GEMINI_RATE_LIMITED' },
      ],
    });
    expect((await chat('yes', preview.reply_id)).body.status).toBe('STALE');
    expect((await chat('Find a dosa')).body.status).toBe('MATCHES');
    const next = (await chat('checkout').expect(200)).body;
    expect(next.status).toBe('PREVIEW');
    expect(next.reply_id).not.toBe(preview.reply_id);
    expect(next.cart).toEqual(preview.cart);
    expect(model).toHaveBeenCalledTimes(2);
    await web.delete('/api/cart/items/D0001').expect(200);
  });
});
