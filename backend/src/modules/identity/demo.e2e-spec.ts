import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { profiles, user } from '@twiggy/database';
import { eq, inArray } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../../app.module.js';
import { configureApp } from '../../configure-app.js';
import { Database } from '../../database/database.service.js';
import { GeminiService } from '../genie/gemini.js';

describe('Try demo', () => {
  let app: INestApplication<App>;
  const ids: string[] = [];
  const model = vi.fn();
  const demo = '/api/auth/demo';
  const history = '/api/genie/history';
  const chat = '/api/genie/chat';

  beforeAll(async () => {
    vi.stubEnv('RENDER', 'true');
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(GeminiService)
      .useValue({ turn: model })
      .compile();
    app = module.createNestApplication();
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    try {
      await app.get(Database).db.delete(user).where(inArray(user.id, ids));
    } finally {
      await app.close();
    }
  });

  async function start(ip: string) {
    const client = request
      .agent(app.getHttpServer())
      .set('CF-Connecting-IP', ip);
    await client.post(demo).send({}).expect(200, { success: true });
    const { body } = await client.get('/api/auth/get-session').expect(200);
    ids.push(body.user.id);
    expect(body.user.demoExpiresAt).toBe(body.session.expiresAt);
    const remaining = Date.parse(body.session.expiresAt) - Date.now();
    expect(remaining).toBeGreaterThan(86_390_000);
    expect(remaining).toBeLessThanOrEqual(86_400_000);
    const profile = (await client.get('/api/profile').expect(200)).body;
    expect(profile).toMatchObject({
      city: 'Bengaluru',
      address: '12 Sample Street, Bengaluru',
      diet: 'veg',
      allergens: ['peanut'],
      budget: 600,
    });
    return {
      client,
      profile,
      id: body.user.id,
      expiry: body.user.demoExpiresAt,
    };
  }

  it('keeps carts, chat, approvals and tracking private across visitors', async () => {
    const [a, b] = await Promise.all([start('192.0.2.1'), start('192.0.2.2')]);
    expect(a.id).not.toBe(b.id);
    expect(a.profile.id).not.toBe(b.profile.id);
    await a.client.post(demo).send({}).expect(409);
    await a.client.get('/api/profile').expect(200, a.profile);
    await a.client.post('/mcp').send({}).expect(401);
    await a.client
      .post('/api/cart/items')
      .send({ dish_id: 'D0001' })
      .expect(200);
    const preview = await a.client
      .post(chat)
      .send({ message: 'checkout' })
      .expect(200);
    expect(preview.body.status).toBe('PREVIEW');
    expect((await b.client.get(history)).body).toMatchObject({
      turns: [],
      pending: null,
      cart: { total: 0 },
    });
    const approve = { message: 'yes', reply_to: preview.body.reply_id };
    expect((await b.client.post(chat).send(approve)).body.status).toBe('STALE');
    const order = await a.client.post(chat).send(approve).expect(200);
    expect(order.body.status).toBe('PLACED');
    const path = '/api/orders/' + order.body.order_id;
    await b.client.get(path).expect(404);
    await b.client
      .post(path + '/cancel')
      .send({})
      .expect(404);
    await a.client.get(path).expect(200);
    expect(model).not.toHaveBeenCalled();
  });

  it('caps bearer access and cleans up expired demos without deleting regular accounts', async () => {
    const { db } = app.get(Database);
    const regular = request
      .agent(app.getHttpServer())
      .set('CF-Connecting-IP', '192.0.2.3');
    await regular
      .post('/api/auth/sign-up/email')
      .send({
        name: 'Demo shopper',
        email: randomUUID() + '@demo.invalid',
        password: randomUUID(),
      })
      .expect(200);
    const account = (await regular.get('/api/auth/get-session')).body.user;
    ids.push(account.id);
    await regular.post(demo).send({}).expect(409);
    const a = await start('192.0.2.4');
    await a.client
      .post('/api/auth/update-user')
      .send({ demoExpiresAt: '2099-01-01T00:00:00Z' })
      .expect(400);
    await a.client.post('/api/profile/token').expect(200);
    const [saved] = await db
      .select()
      .from(profiles)
      .where(eq(profiles.id, a.profile.id));
    expect(saved.tokenExpiresAt?.toISOString()).toBe(a.expiry);
    await db
      .update(user)
      .set({ demoExpiresAt: new Date(0) })
      .where(eq(user.id, a.id));
    await a.client.get('/api/profile').expect(401);
    await start('192.0.2.5');
    expect(
      await db.select().from(profiles).where(eq(profiles.id, a.profile.id)),
    ).toHaveLength(0);
    expect((await a.client.get('/api/auth/get-session')).body).toBeNull();
    expect((await regular.get('/api/auth/get-session')).body.user.id).toBe(
      account.id,
    );
  });

  it('rejects foreign origins and caller-supplied profiles, and limits repeated starts', async () => {
    const api = request(app.getHttpServer());
    await api
      .post(demo)
      .set('Origin', 'https://example.org')
      .send({})
      .expect(403);
    for (let n = 1; n <= 6; n++)
      await api
        .post(demo)
        .set('CF-Connecting-IP', '198.51.100.1')
        .set('X-Forwarded-For', '192.0.2.' + n)
        .send(n === 6 ? {} : { budget: 5000 })
        .expect(n === 6 ? 429 : 400);
  });
});
