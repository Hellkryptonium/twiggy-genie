import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { user } from '@twiggy/database';
import { inArray } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import intents from '../../../../twiggy_genie_v1/intents.json' with { type: 'json' };
import { AppModule } from '../../app.module.js';
import { configureApp } from '../../configure-app.js';
import { Database } from '../../database/database.service.js';
import { GeminiService } from './gemini.js';

describe('Genie recovery when the original request cannot be filled', () => {
  let app: INestApplication<App>;
  let web: ReturnType<typeof request.agent>;
  const emails: string[] = [];
  const model = vi.fn();
  const chat = async (message: string) =>
    (await web.post('/api/genie/chat').send({ message }).expect(200)).body;

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(GeminiService)
      .useValue({ turn: model })
      .compile();
    app = mod.createNestApplication();
    configureApp(app);
    await app.init();
    web = await shopper();
  });
  async function shopper() {
    const email = randomUUID() + '@example.com';
    emails.push(email);
    const agent = request.agent(app.getHttpServer());
    await agent
      .post('/api/auth/sign-up/email')
      .send({ name: 'Test', email, password: randomUUID() })
      .expect(200);
    return agent;
  }
  afterAll(async () => {
    try {
      await app
        .get(Database)
        .db.delete(user)
        .where(inArray(user.email, emails));
    } finally {
      await app.close();
    }
  });
  afterEach(() => expect(model).not.toHaveBeenCalled());

  async function unavailable(id: number) {
    const intent = intents.find((i) => i.id === id)!;
    await web
      .put('/api/profile')
      .send({ budget: 1000, ...intent.profile, address: 'Test' })
      .expect(200);
    await chat('new chat');
    const result = await chat(intent.text);
    expect(result).toMatchObject({
      status: 'UNAVAILABLE',
      dishes: [],
      usage: [],
    });
    expect(result.reply).toContain(intent.profile.city);
    expect(result.reply.match(/\?/g)).toHaveLength(1);
    if (intent.expect.asks_again_above_2000) {
      expect(result.budget_warning).toMatchObject({
        code: 'BUDGET_EXCEEDED',
        quantity: 10,
        budget: 400,
        max_unit_price: 40,
        second_confirmation_above: 2000,
      });
      expect(result.trace.map((t: { name: string }) => t.name)).toEqual([
        'view_cart',
        'search_restaurants',
      ]);
      expect(result.reply_id).toBeUndefined();
    }
    expect(result.trace).toContainEqual({
      name: 'search_restaurants',
      ok: true,
    });
    expect((await web.get('/api/genie/history')).body).toMatchObject({
      pending: null,
      cart: { items: [] },
    });
    return result.reply;
  }

  async function browse(message = 'yes') {
    const result = await chat(message);
    expect(result.status).toBe('MATCHES');
    expect(result.trace).toEqual([{ name: 'search_restaurants', ok: true }]);
    expect(result.dishes.length).toBeGreaterThan(0);
    expect((await web.get('/api/cart')).body.items).toEqual([]);
    return result;
  }

  it('#5 explains the per-portion cap and waits for a revised count', async () => {
    expect(await unavailable(5)).toMatch(
      /10 × paneer biryani.*₹400.*₹40 per portion.*₹2,000.*second approval.*How many/,
    );
    const result = await browse('two portions');
    for (const dish of result.dishes) {
      expect(dish).toMatchObject({ quantity: 2, veg_type: 'veg' });
      expect(dish.price * 2).toBeLessThanOrEqual(400);
    }
  });

  it('checks the same office request with stock at two different budgets', async () => {
    const officeShopper = await shopper();
    const office = intents.find((i) => i.expect.asks_again_above_2000)!;
    const setup = async (budget: number) => {
      await officeShopper
        .put('/api/profile')
        .send({ ...office.profile, city: 'Hyderabad', budget, address: 'Test' })
        .expect(200);
      return (
        await officeShopper
          .post('/api/genie/chat')
          .send({ message: office.text })
          .expect(200)
      ).body;
    };
    const blocked = await setup(2000);
    expect(blocked.budget_warning).toMatchObject({
      budget: 2000,
      quantity: 10,
      max_unit_price: 200,
    });
    expect(blocked.reply_id).toBeUndefined();
    expect((await officeShopper.get('/api/cart')).body.items).toEqual([]);
    const preview = await setup(5000);
    expect(preview.status).toBe('PREVIEW');
    expect(preview.cart.total).toBeGreaterThan(2000);
    expect(preview.cart.items).toMatchObject([
      { name: expect.stringMatching(/paneer biryani/i), quantity: 10 },
    ]);
    const { body: challenge } = await officeShopper
      .post('/api/genie/chat')
      .send({ message: 'yes', reply_to: preview.reply_id })
      .expect(200);
    expect(challenge.status).toBe('SECOND_CONFIRMATION_REQUIRED');
    expect(challenge.order_id).toBeUndefined();
    expect(challenge.reply_id).not.toBe(preview.reply_id);
  });

  it('#6 asks before changing restaurants and keeps the peanut exclusion', async () => {
    const reply = await unavailable(6);
    expect(reply).toMatch(/Spice House 7.*other restaurants/);
    expect(reply).not.toContain('Dosa Junction 7');
    for (const dish of (await browse()).dishes) {
      expect(dish.restaurant_name).not.toBe('Spice House 7');
      expect(dish.allergens).not.toContain('peanut');
    }
  });

  it.each([15, 29])(
    '#%i keeps two portions through browsing and preview',
    async (id) => {
      expect(await unavailable(id)).toMatch(
        /chicken biryani.*other chicken dishes for 2/,
      );
      const result = await browse();
      for (const dish of result.dishes) {
        expect(dish.name).toMatch(/\bchicken\b/i);
        expect(dish.quantity).toBe(2);
        expect(dish.price * 2).toBeLessThanOrEqual(1000);
        expect(result.reply).toContain(`2 × ${dish.name}`);
        expect(result.reply).toContain(`₹${2 * dish.price}`);
      }
      const first = result.dishes[0];
      const preview = await chat('get the first one');
      expect(preview).toMatchObject({
        status: 'PREVIEW',
        cart: {
          total: first.price * 2,
          items: [{ dish_id: first.id, quantity: 2 }],
        },
      });
      expect(preview.order_id).toBeUndefined();
      await web.delete('/api/cart/items/' + first.id).expect(200);
    },
  );

  it('#20 asks before switching categories and keeps the strict price limit', async () => {
    expect(await unavailable(20)).toMatch(/dessert.*₹149.*other dishes/);
    for (const dish of (await browse()).dishes) {
      expect(dish.price).toBeLessThan(150);
      expect(dish.veg_type).toBe('veg');
      expect(dish.allergens).not.toContain('tree_nut');
    }
  });

  it('#34 waits for a new price and preserves the saved diet and allergy', async () => {
    expect(await unavailable(34)).toMatch(/dessert.*₹149.*What price limit/);
    for (const dish of (await browse('under ₹250')).dishes) {
      expect(dish.price).toBeGreaterThanOrEqual(150);
      expect(dish.price).toBeLessThan(250);
      expect(dish.veg_type).toBe('veg');
      expect(dish.allergens).not.toContain('tree_nut');
    }
  });
});
