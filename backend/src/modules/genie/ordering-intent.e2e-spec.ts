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
import { GeminiService } from './gemini.js';

describe('Ordering intent and alternatives', () => {
  let app: INestApplication<App>;
  let web: ReturnType<typeof request.agent>;
  const email = randomUUID() + '@example.com';
  const model = vi.fn();
  const search = (query: string) => {
    model.mockResolvedValueOnce({
      content: {
        role: 'model',
        parts: [
          {
            functionCall: {
              name: 'search_restaurants',
              args: { query },
            },
          },
        ],
      },
    });
  };
  const finish = (text: string) =>
    model.mockResolvedValueOnce({
      content: { role: 'model', parts: [{ text }] },
    });
  const profile = (city: string, budget = 1000, diet = 'nonveg') =>
    web
      .put('/api/profile')
      .send({ city, diet, budget, allergens: [], address: 'Test' })
      .expect(200);
  const chat = async (message: string, reply_to?: string) =>
    (await web.post('/api/genie/chat').send({ message, reply_to }).expect(200))
      .body;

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
  });
  afterAll(async () => {
    try {
      await app.get(Database).db.delete(user).where(eq(user.email, email));
    } finally {
      await app.close();
    }
  });
  beforeEach(async () => {
    model.mockReset();
    await profile('Mumbai');
    await chat('new chat');
  });

  it('previews exactly two eligible portions, never places or doubles an existing cart', async () => {
    const preview = await chat('chicken biryani for two');
    expect(preview.status).toBe('PREVIEW');
    expect(preview.cart.items).toMatchObject([
      { name: expect.stringMatching(/chicken biryani/i), quantity: 2 },
    ]);
    expect(preview.cart.total).toBeLessThanOrEqual(1000);
    expect(preview.trace.map((t: { name: string }) => t.name)).toEqual([
      'view_cart',
      'search_restaurants',
      'add_to_cart',
      'preview_order',
    ]);
    expect((await chat('chicken biryani for two')).status).toBe('CLARIFY');
    expect((await chat('yes', preview.reply_id)).status).toBe('STALE');
    expect((await web.get('/api/cart')).body.items[0].quantity).toBe(2);
    await web
      .delete('/api/cart/items/' + preview.cart.items[0].dish_id)
      .expect(200);
    expect(model).not.toHaveBeenCalled();
  });

  it('keeps an empty cart when the dish is missing, restricted or too expensive', async () => {
    for (const [city, budget, diet] of [
      ['Pune', 1000, 'nonveg'],
      ['Mumbai', 1000, 'veg'],
      ['Mumbai', 100, 'nonveg'],
    ] as const) {
      await profile(city, budget, diet);
      expect((await chat('chicken biryani for two')).status).toBe(
        'UNAVAILABLE',
      );
    }
    expect((await web.get('/api/cart')).body.total).toBe(0);
    expect(model).not.toHaveBeenCalled();
  });

  it('keeps browsing read-only and rejects unrelated dishes from a broader second search', async () => {
    search('chicken biryani');
    search('idli');
    finish('D0005');
    const results = await chat('Show chicken biryani for two');
    expect(results.status).toBe('MATCHES');
    expect(
      results.dishes.every((d: { name: string }) =>
        /chicken biryani/i.test(d.name),
      ),
    ).toBe(true);
    expect(
      model.mock.calls[0][1].map((t: { name: string }) => t.name),
    ).not.toContain('add_to_cart');
    expect((await web.get('/api/cart')).body.total).toBe(0);
  });

  it('keeps the requested category and restaurant when the model switches menus', async () => {
    search('street food');
    finish('D1228');
    const dessert = await chat('a dessert under 150 for a celebration');
    expect(dessert).toMatchObject({ status: 'UNAVAILABLE', dishes: [] });
    expect(JSON.stringify(model.mock.calls[1][0])).not.toContain('Pani Puri');
    await profile('Bengaluru');
    await chat('new chat');
    search('Dosa Junction 7');
    finish('D0169');
    const wrong = await chat('show me recommendations from Spice House 7');
    expect(wrong).toMatchObject({ status: 'UNAVAILABLE', dishes: [] });
    expect((await chat('no')).status).toBe('DECLINED');
    expect((await chat('yes')).status).toBe('STALE');
    expect((await web.get('/api/cart')).body.total).toBe(0);
  });

  it('offers a broader search once and never treats that yes as checkout', async () => {
    await profile('Bengaluru', 1000, 'veg');
    search('dessert');
    finish('D0169');
    const offer = await chat('Chinese food under 400, no soy');
    expect(offer).toMatchObject({ status: 'UNAVAILABLE', dishes: [] });
    expect(offer.reply).toMatch(/browse other dishes\?/);
    const more = await chat('yes');
    expect(more.status).toBe('MATCHES');
    expect(more.trace).toEqual([{ name: 'search_restaurants', ok: true }]);
    for (const dish of more.dishes) {
      expect(dish.price).toBeLessThan(400);
      expect(dish.veg_type).toBe('veg');
      expect(dish.allergens).not.toContain('soy');
    }
    expect((await chat('yes')).status).toBe('STALE');
    expect((await web.get('/api/cart')).body.total).toBe(0);
    expect(model).toHaveBeenCalledTimes(2);
  });
});
