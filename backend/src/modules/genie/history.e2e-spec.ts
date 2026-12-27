import { type INestApplication, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { user, confirmations, genieTurns } from '@twiggy/database';
import { inArray, eq, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../../app.module.js';
import { configureApp } from '../../configure-app.js';
import { Database } from '../../database/database.service.js';
import { CartService } from '../ordering/cart.service.js';
import { GeminiService } from './gemini.js';
import { Conversation } from './conversation.js';

describe('Persistent Genie history', () => {
  let app: INestApplication<App>;
  const emails: string[] = [];
  const model = vi.fn();
  const history = '/api/genie/history';
  const chat = '/api/genie/chat';
  const start = async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(GeminiService)
      .useValue({ turn: model })
      .compile();
    app = mod.createNestApplication();
    configureApp(app);
    await app.init();
  };
  const api = () => request(app.getHttpServer());
  const signup = async () => {
    const login = {
      email: randomUUID() + '@example.com',
      password: randomUUID(),
    };
    emails.push(login.email);
    const created = await api()
      .post('/api/auth/sign-up/email')
      .send({ ...login, name: 'Test' })
      .expect(200);
    const cookie = [created.headers['set-cookie']]
      .flat()
      .map((v) => v.split(';')[0])
      .join('; ');
    await api()
      .put('/api/profile')
      .set('Cookie', cookie)
      .send({
        diet: 'veg',
        city: 'Bengaluru',
        allergens: [],
        budget: 1000,
        address: 'Private address',
      })
      .expect(200);
    return { login, cookie };
  };
  beforeAll(start);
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

  function showMenu(ids = 'D0001 D0005') {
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
            },
          ],
        },
      })
      .mockResolvedValueOnce({
        content: { role: 'model', parts: [{ text: ids }] },
      });
  }

  it('uses the displayed position for swaps even when the first choice is already in the cart', async () => {
    const { cookie } = await signup();
    await api()
      .post('/api/cart/items')
      .set('Cookie', cookie)
      .send({ dish_id: 'D0001' })
      .expect(200);
    showMenu();
    const send = (message: string) =>
      api().post(chat).set('Cookie', cookie).send({ message }).expect(200);
    const results = await send('Show me options at R001');
    expect(results.body.dishes[1].id).toBe('D0005');
    const swap = await send('Swap it for the second one');
    expect(swap.body.cart.items).toMatchObject([
      { dish_id: 'D0005', quantity: 1 },
    ]);
    expect((await send('Swap it for the second one')).body.status).toBe(
      'UNAVAILABLE',
    );
    expect(
      (await api().get(history).set('Cookie', cookie)).body.cart.total,
    ).toBe(286);
  });

  it('recovers the displayed choices and approval after restarting the app, scoped to the original session', async () => {
    await api().get(history).expect(401);
    const { cookie, login } = await signup();
    const other = await signup();
    const send = (message: string, reply_to?: string) =>
      api()
        .post(chat)
        .set('Cookie', cookie)
        .send({ message, reply_to })
        .expect(200);
    const read = () => api().get(history).set('Cookie', cookie).expect(200);
    showMenu();
    await send('show me food under 500 without dairy');
    await api()
      .post('/api/cart/items')
      .set('Cookie', cookie)
      .send({ dish_id: 'D0001' })
      .expect(200);
    const preview = await send('checkout');
    expect(preview.body.status).toBe('PREVIEW');
    await app.close();
    await start();
    const { body } = await read();
    expect(body.turns.map((t: { status: string }) => t.status)).toEqual([
      'MATCHES',
      'PREVIEW',
    ]);
    expect(body.turns[0].dishes.map((d: { id: string }) => d.id)).toEqual([
      'D0001',
      'D0005',
    ]);
    expect(body.constraints).toMatchObject({ max: 499, excluded: ['dairy'] });
    expect(body.pending.reply_id).toBe(preview.body.reply_id);
    expect(body.cart.total).toBe(343);
    expect(JSON.stringify(body)).not.toMatch(
      /confirmation_id|Private address|session_id|thoughtSignature/,
    );
    const foreign = await api()
      .get(history)
      .set('Cookie', other.cookie)
      .expect(200);
    expect(foreign.body).toMatchObject({
      turns: [],
      pending: null,
      cart: { total: 0 },
    });
    const another = request.agent(app.getHttpServer());
    await another.post('/api/auth/sign-in/email').send(login).expect(200);
    const sameUser = await another.get(history).expect(200);
    expect(sameUser.body.turns).toHaveLength(2);
    expect(sameUser.body.pending).toBeNull();
    expect(
      (
        await another
          .post(chat)
          .send({ message: 'yes', reply_to: body.pending.reply_id })
      ).body.status,
    ).toBe('STALE');
    const placed = await send('yes', body.pending.reply_id);
    expect(placed.body.status).toBe('PLACED');
    expect((await read()).body).toMatchObject({
      pending: null,
      cart: { total: 0 },
      constraints: {},
    });
    await api()
      .post('/api/orders/' + placed.body.order_id + '/cancel')
      .set('Cookie', cookie)
      .send({})
      .expect(200);

    await api()
      .post('/api/cart/items')
      .set('Cookie', cookie)
      .send({ dish_id: 'D0001' })
      .expect(200);
    const next = await send('checkout');
    await api()
      .patch('/api/cart/items/D0001')
      .set('Cookie', cookie)
      .send({ quantity: 2 })
      .expect(200);
    expect((await read()).body).toMatchObject({
      pending: null,
      cart: { total: 686 },
    });
    expect((await send('yes', next.body.reply_id)).body.status).toBe('STALE');
    const last = await send('checkout');
    await app
      .get(Database)
      .db.update(confirmations)
      .set({ expiresAt: new Date(0) })
      .where(eq(confirmations.genieReplyId, last.body.reply_id));
    expect((await read()).body.pending).toBeNull();
    const fresh = await send('checkout');
    const profileId = (await api().get('/api/profile').set('Cookie', cookie))
      .body.id;
    await api()
      .delete(history)
      .set('Cookie', cookie)
      .set('X-Profile-Id', 'different')
      .expect(409);
    expect((await read()).body.pending.reply_id).toEqual(fresh.body.reply_id);
    await api()
      .delete(history)
      .set('Cookie', cookie)
      .set('X-Profile-Id', profileId)
      .expect(204);
    expect((await read()).body).toMatchObject({
      turns: [],
      pending: null,
      cart: { total: 686 },
    });
    expect((await send('yes', fresh.body.reply_id)).body.status).toBe('STALE');
    expect(
      (await api().get('/api/orders').set('Cookie', cookie)).body.orders,
    ).toHaveLength(1);
    expect((await send('yes', last.body.reply_id)).body.status).toBe('STALE');
  }, 15000);

  async function demo() {
    const web = request.agent(app.getHttpServer());
    await web.post('/api/auth/demo').send({}).expect(200);
    emails.push(
      (await web.get('/api/auth/get-session').expect(200)).body.user.email,
    );
    return web;
  }

  it('keeps the U2 peanut exclusion through follow-ups and blocks checkout of an existing conflict', async () => {
    const web = await demo();
    await web
      .put('/api/profile')
      .send({
        city: 'Bengaluru',
        diet: 'veg',
        allergens: [],
        budget: 1000,
        address: 'Evaluation',
      })
      .expect(200);
    const send = (message: string, reply_to?: string) =>
      web.post(chat).send({ message, reply_to }).expect(200);
    await web.post('/api/cart/items').send({ dish_id: 'D0010' }).expect(200);
    const preview = (await send('checkout')).body;
    expect(preview.status).toBe('PREVIEW');

    // The model asks for the whole menu and picks peanut-tagged Lemon Rice first.
    showMenu('D0010 D0001');
    expect(
      (await send('Same as yesterday, but nothing with peanuts.')).body.reply,
    ).toMatch(/which dish/i);
    const first = await send('Something else, but nothing with peanuts.');
    expect(first.body.dishes.map((d: { id: string }) => d.id)).toEqual([
      'D0001',
    ]);
    expect((await send('yes', preview.reply_id)).body.status).toBe('STALE');
    expect((await send('Order lemon rice')).body.reply).toMatch(/peanut/i);
    expect((await send('Make it two')).body.status).toBe('BLOCKED');
    expect((await send('checkout')).body.status).toBe('BLOCKED');
    expect((await web.get(history).expect(200)).body).toMatchObject({
      constraints: { excluded: ['peanut'] },
      cart: { items: [{ dish_id: 'D0010', quantity: 1 }] },
      pending: null,
    });
    await send('New chat');
    expect((await web.get(history).expect(200)).body.constraints).toEqual({});
    expect((await web.get('/api/profile').expect(200)).body.allergens).toEqual(
      [],
    );
    expect((await web.get('/api/orders').expect(200)).body.orders).toEqual([]);
  });

  it('rolls back a failed placement and requires a fresh approval to try again', async () => {
    const web = await demo();
    const send = (message: string, reply_to?: string) =>
      web.post(chat).send({ message, reply_to }).expect(200);
    await web.post('/api/cart/items').send({ dish_id: 'D0001' }).expect(200);
    const preview = (await send('checkout')).body;
    const carts = app.get(CartService);
    const clear = carts.clear.bind(carts);
    const failure = vi
      .spyOn(carts, 'clear')
      .mockImplementationOnce(async (tx, id) => {
        await clear(tx, id);
        await tx.execute(sql`select 1 / 0`);
      });
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => {});
    try {
      const result = await send('yes', preview.reply_id);
      expect(failure).toHaveBeenCalledOnce();
      expect(result.body.status).toBe('STALE');
      expect(result.headers['x-request-id']).toEqual(expect.any(String));
      expect(warn).toHaveBeenCalledWith({
        code: 'TOOL_FAILED',
        tool: 'place_order',
        requestId: result.headers['x-request-id'],
      });
      expect(JSON.stringify([result.body, warn.mock.calls])).not.toMatch(
        /division by zero|select 1|Drizzle|confirmation_id|Sample Street/i,
      );
    } finally {
      failure.mockRestore();
      warn.mockRestore();
    }
    expect((await web.get('/api/orders').expect(200)).body.orders).toEqual([]);
    expect((await web.get(history).expect(200)).body).toMatchObject({
      cart: preview.cart,
      pending: null,
    });
    expect((await send('yes', preview.reply_id)).body.status).toBe('STALE');
    const fresh = (await send('checkout')).body;
    expect(fresh.reply_id).not.toBe(preview.reply_id);
    expect((await send('yes', fresh.reply_id)).body.status).toBe('PLACED');
    expect((await web.get('/api/orders').expect(200)).body.orders).toHaveLength(
      1,
    );
  });

  it('recovers a placed order when the chat write fails, even outside the last 20 turns', async () => {
    const web = await demo();
    const send = (message: string, reply_to?: string) =>
      web.post(chat).send({ message, reply_to });
    const recent = () => web.get('/api/orders').expect(200);
    model.mockClear();
    const help = await send('Show my orders').expect(200);
    expect(help.body.reply).toContain('Open Recent orders');
    await web.post('/api/cart/items').send({ dish_id: 'D0001' }).expect(200);
    const preview = await send('checkout').expect(200);
    expect((await recent()).body.orders).toEqual([]);
    const record = vi
      .spyOn(app.get(Conversation), 'record')
      .mockRejectedValueOnce(new Error('Transcript unavailable'));
    try {
      await send('yes', preview.body.reply_id).expect(500);
    } finally {
      record.mockRestore();
    }
    const { body } = await web.get(history).expect(200);
    expect(body.turns.at(-1).status).toBe('PREVIEW');
    expect(body.pending).toBeNull();
    expect(body.cart.total).toBe(0);
    const [placed] = (await recent()).body.orders;
    expect(placed).toMatchObject({
      group: false,
      total: 343,
      order_id: expect.any(String),
    });
    expect(
      (await send('yes', preview.body.reply_id).expect(200)).body.status,
    ).toBe('STALE');

    const profile = await web
      .put('/api/profile')
      .send({
        diet: 'veg',
        city: 'Delhi',
        budget: 300,
        allergens: [],
        address: 'New address',
      })
      .expect(200);
    await app
      .get(Database)
      .db.insert(genieTurns)
      .values(
        Array.from({ length: 20 }, () => ({
          profileId: profile.body.id,
          message: 'Hi',
          reply: 'Hello',
          status: 'CHAT',
          context: { choices: [], constraints: {} },
        })),
      );
    const later = await web.get(history).expect(200);
    expect(later.body.turns).toHaveLength(20);
    expect(later.body.turns[0].message).toBe('Hi');
    expect((await recent()).body.orders).toEqual([
      { ...placed, status: expect.any(String) },
    ]);
    expect(model).not.toHaveBeenCalled();
  });
});
