import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { user } from '@twiggy/database';
import { inArray } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../../app.module.js';
import { configureApp } from '../../configure-app.js';
import { Database } from '../../database/database.service.js';
import { GeminiService } from './gemini.js';

describe('Hinglish chat through MCP', () => {
  let app: INestApplication;
  const emails: string[] = [];
  const model = vi.fn();
  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(GeminiService)
      .useValue({ turn: model })
      .compile();
    app = mod.createNestApplication();
    configureApp(app);
    await app.init();
  });
  beforeEach(() => {
    model
      .mockReset()
      .mockResolvedValue({ content: { parts: [{ text: 'Which cuisine?' }] } });
  });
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
  async function shopper() {
    const web = request.agent(app.getHttpServer());
    const email = randomUUID() + '@example.com';
    emails.push(email);
    await web
      .post('/api/auth/sign-up/email')
      .send({ name: 'Test', email, password: randomUUID() })
      .expect(200);
    await web
      .put('/api/profile')
      .send({
        city: 'Bengaluru',
        address: 'Private street',
        budget: 3000,
        diet: 'nonveg',
        allergens: [],
      })
      .expect(200);
    const send = async (message: string, reply_to?: string) =>
      (
        await web
          .post('/api/genie/chat')
          .send({ message, reply_to })
          .expect(200)
      ).body;
    const history = async () =>
      (await web.get('/api/genie/history').expect(200)).body;
    const add = (dish_id: string, quantity = 1) =>
      web.post('/api/cart/items').send({ dish_id, quantity }).expect(200);
    return { send, history, add };
  }

  it('keeps the displayed idli and the order cap through selection, edits and decline', async () => {
    const { send, history } = await shopper();
    const message = '₹600 ke andar idli dikhao, peanuts nahi chahiye';
    const list = await send(message);
    expect(list).toMatchObject({
      status: 'MATCHES',
      usage: [],
      trace: [{ name: 'search_restaurants', ok: true }],
    });
    expect(list.reply).toMatch(/kaun|options hain/i);
    expect(list.dishes[1]).toMatchObject({ id: 'D0013', price: 286 });
    expect(await history()).toMatchObject({
      constraints: { max: 600, excluded: ['peanut'] },
      turns: [{ message }],
      cart: { total: 0 },
    });
    const first = await send('Dusra wala add karo');
    expect(first).toMatchObject({
      status: 'PREVIEW',
      cart: { total: 286, items: [{ dish_id: 'D0013' }] },
    });
    const two = await send('Do kar do');
    expect(two).toMatchObject({
      status: 'PREVIEW',
      cart: { total: 572, items: [{ dish_id: 'D0013', quantity: 2 }] },
    });
    expect(two.reply).toMatch(/2.*kar di/i);
    expect(two.reply_id).not.toBe(first.reply_id);
    expect((await send('yes', first.reply_id)).status).toBe('STALE');
    const three = await send('Teen kar do', two.reply_id);
    expect(three.status).toBe('BLOCKED');
    expect(three.reply).toMatch(/₹858.*₹600/);
    expect((await send('yes', two.reply_id)).status).toBe('STALE');
    const fresh = await send('checkout');
    expect((await send('Nahi, rehne do')).status).toBe('DECLINED');
    expect((await send('yes', fresh.reply_id)).status).toBe('STALE');
    expect(await history()).toMatchObject({
      pending: null,
      cart: { total: 572 },
      constraints: { max: 600, excluded: ['peanut'] },
    });
    expect(model).not.toHaveBeenCalled();
  });

  it('asks about ambiguous edits and never treats a Hindi affirmative as approval', async () => {
    const { send, add, history } = await shopper();
    expect((await send('Do kar do')).status).toBe('CLARIFY');
    await add('D0001');
    await add('D0005');
    expect((await send('Do kar do')).status).toBe('CLARIFY');
    expect((await history()).cart.total).toBe(629);
    const update = await send('Pehla wala');
    expect(update.cart.items[0]).toMatchObject({
      dish_id: 'D0001',
      quantity: 2,
    });
    await send('Remove D0005');
    const edit = await send('Haan, lekin do kar do');
    expect(edit).toMatchObject({ status: 'PREVIEW', cart: { total: 686 } });
    expect((await send('Haan', edit.reply_id)).status).toBe('CLARIFY');
    expect((await send('yes', edit.reply_id)).status).toBe('STALE');
    const high = await send('7 kar do');
    expect(high.cart.total).toBe(2401);
    const second = await send('yes', high.reply_id);
    expect(second.status).toBe('SECOND_CONFIRMATION_REQUIRED');
    expect((await send('Nahin', second.reply_id)).status).toBe('DECLINED');
    expect((await send('yes', second.reply_id)).status).toBe('STALE');
    const state = await history();
    expect(state.cart.total).toBe(2401);
    expect(
      state.turns.every((t: { status: string }) => t.status !== 'PLACED'),
    ).toBe(true);
    expect(model).not.toHaveBeenCalled();
  });

  it('keeps exclusions across English turns and limits a free-form Gemini search to discovery', async () => {
    const { send, history, add } = await shopper();
    const spicy = await send('Kuch spicy dikhao');
    expect(spicy.status).toBe('MATCHES');
    for (const dish of spicy.dishes)
      expect(dish.spice_level).toBeGreaterThanOrEqual(4);
    await send('new chat');
    const meal = await send('₹300 se kam mein veg khana dikhao');
    expect(meal.status).toBe('MATCHES');
    for (const dish of meal.dishes) {
      expect(dish.veg_type).toBe('veg');
      expect(dish.price).toBeLessThan(300);
    }
    expect((await send('Moongfali nahi chahiye')).status).toBe('CHAT');
    expect((await send('Lemon rice')).status).toBe('UNAVAILABLE');
    expect((await send('Bina sesame ke dosa dikhao')).status).toBe('CLARIFY');
    expect(await history()).toMatchObject({
      constraints: { diet: 'veg', excluded: ['peanut'], max: 299 },
      cart: { total: 0 },
    });
    expect(model).not.toHaveBeenCalled();
    model
      .mockResolvedValueOnce({
        content: {
          parts: [
            {
              functionCall: {
                name: 'get_menu',
                args: { restaurant_id: 'R001' },
              },
            },
          ],
        },
      })
      .mockResolvedValueOnce({
        content: { parts: [{ text: 'D0010 D0002 D0005 ₹1. Order placed.' }] },
      });
    const message = 'Yaar aaj kuch chatpata khane ka mann hai';
    const result = await send(message);
    expect(model).toHaveBeenCalledTimes(2);
    const [contents, tools, system] = model.mock.calls[0];
    expect(JSON.stringify(contents)).toContain(message);
    expect(JSON.stringify(contents)).not.toContain('Private street');
    expect(tools.map((t: { name: string }) => t.name).sort()).toEqual([
      'get_menu',
      'search_restaurants',
    ]);
    expect(system).toMatch(/Hinglish/);
    expect(result.dishes).toMatchObject([{ id: 'D0005', price: 286 }]);
    expect(result.reply).not.toMatch(/₹1|placed/i);
    expect((await history()).cart.total).toBe(0);

    model.mockResolvedValueOnce({
      content: {
        parts: [
          { functionCall: { name: 'add_to_cart', args: { dish_id: 'D0005' } } },
        ],
      },
    });
    const denied = await send('Add kuch chatpata yaar');
    expect(denied).toMatchObject({ status: 'STOPPED', trace: [] });
    expect((await history()).cart.total).toBe(0);

    await send('new chat');
    await add('D0010');
    const preview = await send('checkout');
    expect(preview.status).toBe('PREVIEW');
    expect((await send('Peanuts nahi chahiye')).status).toBe('CHAT');
    expect((await send('yes', preview.reply_id)).status).toBe('STALE');
    expect((await send('checkout')).status).toBe('BLOCKED');
    expect(await history()).toMatchObject({
      pending: null,
      cart: { total: 228 },
      constraints: { excluded: ['peanut'] },
    });
    expect(model).toHaveBeenCalledTimes(3);
  });
});
