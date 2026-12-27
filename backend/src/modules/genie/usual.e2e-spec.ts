import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { orders, profiles, user } from '@twiggy/database';
import { eq, inArray, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../../app.module.js';
import { configureApp } from '../../configure-app.js';
import { Database } from '../../database/database.service.js';
import { GeminiService } from './gemini.js';

describe('My usual through signed-in chat', () => {
  let app: INestApplication;
  const emails: string[] = [];
  const sessions: ReturnType<typeof request.agent>[] = [];
  const created: string[] = [];
  const model = vi.fn();
  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(GeminiService)
      .useValue({ turn: model })
      .compile();
    app = mod.createNestApplication();
    configureApp(app);
    await app.init();
    // Keep the signup limit intact. Each case starts with fresh profiles.
    for (let i = 0; i < 3; i++) {
      const email = randomUUID() + '@example.com';
      emails.push(email);
      const web = request.agent(app.getHttpServer());
      await web
        .post('/api/auth/sign-up/email')
        .send({ name: 'Test', email, password: randomUUID() })
        .expect(200);
      sessions.push(web);
    }
  });
  afterEach(async () => {
    await app
      .get(Database)
      .db.delete(profiles)
      .where(inArray(profiles.id, created.splice(0)));
    expect(model.mock.calls).toHaveLength(0);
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

  async function shopper(index = 0, city = 'Delhi') {
    const web = sessions[index];
    const save = (changes = {}) =>
      web
        .put('/api/profile')
        .send({
          city,
          diet: 'nonveg',
          budget: 3000,
          allergens: [],
          address: 'Private street',
          ...changes,
        })
        .expect(200);
    const { body: profile } = await save();
    created.push(profile.id);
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
    // Use the ordinary checkout API so no chat transcript is needed to learn a usual.
    const place = async (dish: string, quantity = 1) => {
      await add(dish, quantity);
      const {
        body: { confirmation_id },
      } = await web.post('/api/orders/preview').expect(200);
      const approve = (confirm_high_value = false) =>
        web
          .post('/api/orders')
          .send({ confirmation_id, confirm_high_value })
          .expect(200);
      let { body } = await approve();
      if (body.status === 'SECOND_CONFIRMATION_REQUIRED')
        body = (await approve(true)).body;
      expect(body.status).toBe('PLACED');
      return body.order_id as string;
    };
    return { web, profile, save, send, history, add, place };
  }

  it('counts separate orders, excludes cancellations and isolates shoppers', async () => {
    const a = await shopper();
    const empty = await a.send('My usual');
    expect(empty).toMatchObject({
      status: 'UNAVAILABLE',
      can_browse: true,
      dishes: [],
    });
    expect(empty.reply).toMatch(/two|twice/i);
    expect((await a.send('yes')).status).toBe('MATCHES');
    await a.place('D0052', 5);
    expect((await a.send('my usual')).dishes).toEqual([]);
    expect((await a.send('first one')).status).toBe('CLARIFY');
    const id = await a.place('D0052');
    expect((await a.send('my usual')).dishes[0].id).toBe('D0052');
    const other = await shopper(1);
    const separate = await other.send('my usual from Royal Point');
    expect(separate.dishes).toEqual([]);
    expect(separate.reply).not.toContain('Kung Pao');
    await a.web.post('/api/orders/' + id + '/cancel').expect(200);
    expect((await a.send('What do I usually order?')).dishes).toEqual([]);
    expect((await a.history()).cart.total).toBe(0);
  });

  it('ranks by frequency then recency, scopes the lookup and waits for selection and approval', async () => {
    const { place, send, history } = await shopper(1);
    await place('D0052');
    await place('D0201');
    await place('D0201');
    await place('D0052', 2);
    expect((await send('What do I usually order?')).dishes[0].id).toBe('D0052');
    await place('D0201');
    await place('D0053');
    await place('D0053');
    const usual = await send('Order my usual');
    expect(usual.dishes[0].id).toBe('D0201');
    expect(usual.reply).toContain('3 orders');
    expect((await send('My usual from Royal Point')).dishes[0].id).toBe(
      'D0053',
    );
    await place('D0052', 2);
    expect((await send('My usual from Royal')).dishes).toEqual([]);
    const result = await send('My usual from Royal Point');
    expect(result).toMatchObject({
      status: 'MATCHES',
      usage: [],
      trace: [
        { name: 'view_cart', ok: true },
        { name: 'get_menu', ok: true },
      ],
      dishes: [{ id: 'D0052', restaurant_id: 'R003', quantity: 2, price: 231 }],
    });
    expect(result.reply).toContain('3 orders');
    expect(result.reply).toContain('₹462');
    const saved = await history();
    expect(saved.turns.at(-1).dishes).toEqual(result.dishes);
    expect(saved).toMatchObject({ pending: null, cart: { total: 0 } });
    expect(JSON.stringify(saved)).not.toContain('Private street');
    expect((await send('yes')).status).toBe('STALE');
    const preview = await send('Get it');
    expect(preview).toMatchObject({ status: 'PREVIEW', cart: { total: 462 } });
    expect((await send('yes', preview.reply_id)).status).toBe('PLACED');
    expect((await history()).cart.total).toBe(0);
  });

  it('uses current prices, respects changes to profile and chat limits, and offers recovery', async () => {
    const { place, send, history, save, profile } = await shopper(
      2,
      'Bengaluru',
    );
    await place('D0010');
    await place('D0010', 2);
    // Change only our own historical snapshot. Never edit the shared seed.
    await app
      .get(Database)
      .db.update(orders)
      .set({
        cart: sql`jsonb_set(${orders.cart}, '{items,0,unit_price}', '100')`,
      })
      .where(eq(orders.profileId, profile.id));
    expect((await send('My usual')).dishes[0]).toMatchObject({
      price: 228,
      quantity: 2,
    });
    await save({ allergens: ['peanut'] });
    expect((await send('Add D0010')).status).toBe('UNAVAILABLE');
    const blocked = await send('Order my usual');
    expect(blocked).toMatchObject({
      status: 'UNAVAILABLE',
      dishes: [],
      can_browse: true,
    });
    expect(blocked.reply).toMatch(/peanut/i);
    const other = await send('Show alternatives');
    expect(other.status).toBe('MATCHES');
    for (const dish of other.dishes)
      expect(dish.allergens).not.toContain('peanut');
    await save({ city: 'Pune' });
    expect((await send('My usual')).dishes).toEqual([]);
    await save({ budget: 400 });
    expect((await send('My usual')).dishes).toEqual([]);
    await save();
    expect((await send('My usual from Chaat Hub under ₹400')).reply).toContain(
      '₹456',
    );
    expect((await send('My usual')).dishes).toEqual([]);
    await send('new chat');
    expect((await send('My usual without peanuts')).reply).toMatch(/peanut/i);
    expect((await send('My usual')).reply).toMatch(/peanut/i);
    expect(await history()).toMatchObject({
      pending: null,
      cart: { total: 0 },
    });
  });

  it('keeps a conflicting cart, retires the old approval and respects a diet change', async () => {
    const { place, add, send, save, history } = await shopper();
    await place('D0052');
    await place('D0052');
    await add('D0201');
    const preview = await send('checkout');
    expect(await send('my usual')).toMatchObject({
      status: 'CLARIFY',
      dishes: [],
    });
    expect((await send('yes', preview.reply_id)).status).toBe('STALE');
    expect((await history()).cart.items).toMatchObject([{ dish_id: 'D0201' }]);
    await send('Remove D0201');
    await add('D0053');
    await save({ budget: 400 });
    expect((await send('my usual')).reply).toContain('₹216');
    expect((await history()).cart.total).toBe(184);
    await send('Remove D0053');
    await save({ diet: 'veg' });
    expect((await send('My usual from Royal Point 3')).dishes).toEqual([]);
    expect((await history()).cart.total).toBe(0);
  });

  it('finds cheaper options at the same restaurant and checks yesterday in India against a new exclusion', async () => {
    const { place, send, history } = await shopper(0, 'Bengaluru');
    await place('D0001', 2);
    await place('D0001', 2);
    const alternative = await send('Something like my usual, but cheaper');
    expect(alternative.status).toBe('MATCHES');
    expect(alternative.dishes.length).toBeGreaterThan(0);
    for (const item of alternative.dishes) {
      expect(item).toMatchObject({ restaurant_id: 'R001', quantity: 2 });
      expect(item.price).toBeLessThan(343);
    }
    const orderId = await place('D0010');
    await app
      .get(Database)
      .db.update(orders)
      .set({ placedAt: sql`now() - interval '1 day'` })
      .where(eq(orders.id, orderId));
    expect((await send('Same as yesterday')).dishes[0].id).toBe('D0010');
    const blocked = await send('Same as yesterday, but nothing with peanuts.');
    expect(blocked.reply).toMatch(/peanut/i);
    expect(blocked.dishes).toEqual([]);
    expect(await history()).toMatchObject({
      pending: null,
      cart: { items: [] },
    });
  });

  it('asks which branch and keeps the high-value prompts separate', async () => {
    const { place, send, history } = await shopper(1, 'Bengaluru');
    await place('D0151');
    await place('D0151', 15);
    await place('D2401');
    await place('D2401');
    const ambiguous = await send('My usual from Dosa Junction');
    expect(ambiguous).toMatchObject({ status: 'CLARIFY', dishes: [] });
    expect(ambiguous.reply).toMatch(/Dosa Junction 7/);
    expect(ambiguous.reply).toMatch(/Dosa Junction 97/);
    const scoped = await send('My usual from Dosa Junction 7');
    expect(scoped.dishes[0]).toMatchObject({ id: 'D0151', quantity: 15 });
    const preview = await send('first one');
    expect(preview).toMatchObject({ status: 'PREVIEW', cart: { total: 2220 } });
    const second = await send('yes', preview.reply_id);
    expect(second.status).toBe('SECOND_CONFIRMATION_REQUIRED');
    expect(second.order_id).toBeUndefined();
    expect((await send('yes', preview.reply_id)).status).toBe('STALE');
    expect((await send('yes', second.reply_id)).status).toBe('PLACED');
    expect((await history()).cart.total).toBe(0);
  });
});
