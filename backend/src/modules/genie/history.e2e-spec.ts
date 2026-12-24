import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { user, confirmations } from '@twiggy/database';
import { inArray, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../../app.module.js';
import { configureApp } from '../../configure-app.js';
import { Database } from '../../database/database.service.js';
import { GeminiService } from './gemini.js';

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

  function showMenu() {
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
        content: { role: 'model', parts: [{ text: 'D0001 D0005' }] },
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
    expect((await send('yes', last.body.reply_id)).body.status).toBe('STALE');
  }, 15000);
});
