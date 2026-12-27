import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { confirmations, orders, sharedOrders, user } from '@twiggy/database';
import { randomUUID } from 'node:crypto';
import { eq, inArray, sql } from 'drizzle-orm';
import request from 'supertest';
import { AppModule } from '../../app.module.js';
import { configureApp } from '../../configure-app.js';
import { Database } from '../../database/database.service.js';
import { GeminiService } from '../genie/gemini.js';

const base = '/api/shared-orders';
type Web = ReturnType<typeof request.agent>;
const save = (web: Web, changes = {}) =>
  web
    .put('/api/profile')
    .send({
      city: 'Bengaluru',
      budget: 3000,
      diet: 'veg',
      allergens: [],
      address: 'Private street',
      ...changes,
    })
    .expect(200);
const change = (web: Web, id: string, input: object) =>
  web.post(base + '/' + id).send(input);
const set = (
  web: Web,
  id: string,
  dish_id: string,
  quantity = 1,
  previous = 0,
) => change(web, id, { action: 'set', dish_id, quantity, previous });
const respond = (web: Web, id: string, reply_id: string, answer = 'yes') =>
  change(web, id, { action: 'reply', reply_id, answer });
const join = (web: Web, invite: string) =>
  web.post(base + '/join').send({ invite });
const view = async (web: Web, id: string) =>
  (await web.get(base + '/' + id).expect(200)).body;

describe('Shared orders through signed-in sessions', () => {
  let app: INestApplication;
  let db: Database['db'];
  const sessions: Web[] = [];
  const emails: string[] = [];
  const model = vi.fn();
  let owner: Web, friend: Web, other: Web;
  const password = randomUUID();
  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(GeminiService)
      .useValue({ turn: model })
      .compile();
    app = module.createNestApplication();
    configureApp(app);
    await app.init();
    db = app.get(Database).db;
    for (const name of ['Owner', 'Friend', 'Other']) {
      const web = request.agent(app.getHttpServer());
      const email = randomUUID() + '@example.com';
      emails.push(email);
      await web
        .post('/api/auth/sign-up/email')
        .send({ name, email, password })
        .expect(200);
      sessions.push(web);
    }
    [owner, friend, other] = sessions;
  });
  beforeEach(async () => {
    await save(owner);
    await save(friend, { allergens: ['peanut'], budget: 600 });
    await save(other);
  });
  afterAll(async () => {
    try {
      await db.delete(user).where(inArray(user.email, emails));
    } finally {
      await app.close();
    }
    expect(model).not.toHaveBeenCalled();
  });
  const create = async (budget = 1500) => {
    const { body } = await owner
      .post(base)
      .send({ restaurant_id: 'R001', budget })
      .expect(200);
    return body as { id: string; invite: string };
  };
  const preview = async (id: string) =>
    (
      await change(owner, id, {
        action: 'preview',
        revision: (await view(owner, id)).revision,
      }).expect(200)
    ).body;

  it('requires a valid invite and sign-in, limits membership to the delivery city and hides private data', async () => {
    const { id, invite } = await create();
    await request(app.getHttpServer())
      .post(base + '/join')
      .send({ invite })
      .expect(401);
    await other.get(base + '/' + id).expect(404);
    await set(other, id, 'D0001').expect(404);
    await join(other, 'a'.repeat(43)).expect(404);
    await save(other, { city: 'Delhi' });
    await join(other, invite).expect(409);
    await join(friend, invite).expect(200);
    await join(friend, invite).expect(200);
    const state = await view(friend, id);
    expect(state.members).toHaveLength(2);
    expect(JSON.stringify(state)).not.toContain(invite);
    expect(JSON.stringify(state)).not.toMatch(
      /Private street|@example.com|profileId|inviteHash|reply_id/,
    );
    await db
      .update(sharedOrders)
      .set({ inviteExpiresAt: sql`clock_timestamp() - interval '1 second'` })
      .where(eq(sharedOrders.id, id));
    await save(other);
    await join(other, invite).expect(404);
    await set(friend, id, 'D0013').expect(200);
  });

  it('checks the contributor, menu and both budgets even for direct writes', async () => {
    await owner
      .post(base)
      .send({ restaurant_id: 'R001', budget: 3001 })
      .expect(409);
    const { id, invite } = await create();
    await join(friend, invite).expect(200);
    expect(
      (await view(friend, id)).menu.map((d: { id: string }) => d.id),
    ).not.toContain('D0010');
    await set(friend, id, 'D0010').expect(409);
    await set(friend, id, 'D0002').expect(409);
    await set(friend, id, 'D0026').expect(409);
    await set(friend, id, 'D0013', 3).expect(409);
    await set(owner, id, 'D0010').expect(200);
    await set(friend, id, 'D0010', 0, 1).expect(409);
    await change(friend, id, {
      action: 'set',
      dish_id: 'D0010',
      previous: 1,
      quantity: 0,
      profileId: 'owner',
    }).expect(400);
    await set(friend, id, 'D0013').expect(200);
    const stale = await preview(id);
    await save(friend, { budget: 200 });
    expect((await view(owner, id)).checkout_ready).toBe(false);
    await save(friend, { budget: 600 });
    await respond(owner, id, stale.reply_id).expect(409);
    await save(friend, { budget: 200 });
    await set(friend, id, 'D0013', 0, 1).expect(200);
    expect((await view(owner, id)).total).toBe(228);
  });

  it('keeps same-dish contributions separate and serializes simultaneous edits at the shared cap', async () => {
    const { id, invite } = await create(600);
    await join(friend, invite).expect(200);
    await join(other, invite).expect(200);
    await Promise.all([
      set(owner, id, 'D0013').expect(200),
      set(friend, id, 'D0013').expect(200),
    ]);
    const state = await view(owner, id);
    expect(state.total).toBe(572);
    expect(
      state.members
        .map((m: { subtotal: number }) => m.subtotal)
        .sort((a: number, b: number) => a - b),
    ).toEqual([0, 286, 286]);
    await set(friend, id, 'D0013', 0, 1).expect(200);
    const responses = await Promise.all([
      set(friend, id, 'D0013'),
      set(other, id, 'D0013'),
    ]);
    expect(
      responses.map((r) => r.status).sort((a: number, b: number) => a - b),
    ).toEqual([200, 409]);
    expect((await view(owner, id)).total).toBe(572);
  });

  it('binds the preview to the owner, session and group and rejects stale and expired replies', async () => {
    const { id, invite } = await create();
    await join(friend, invite).expect(200);
    await set(owner, id, 'D0001').expect(200);
    const state = await view(friend, id);
    await change(friend, id, {
      action: 'preview',
      revision: state.revision,
    }).expect(403);
    const first = await preview(id);
    await respond(friend, id, first.reply_id).expect(403);
    await respond(friend, id, first.reply_id, 'no').expect(403);
    await respond(owner, id, first.reply_id, 'haan').expect(400);
    const secondSession = request.agent(app.getHttpServer());
    await secondSession
      .post('/api/auth/sign-in/email')
      .send({ email: emails[0], password })
      .expect(200);
    await respond(secondSession, id, first.reply_id).expect(409);
    await owner
      .post('/api/orders')
      .send({ confirmation_id: first.reply_id })
      .expect(409);
    await respond(owner, (await create()).id, first.reply_id).expect(409);
    expect(
      (await owner.get('/api/genie/history').expect(200)).body.pending,
    ).toBeNull();
    await set(friend, id, 'D0013').expect(200);
    await change(owner, id, {
      action: 'preview',
      revision: state.revision,
    }).expect(409);
    await respond(owner, id, first.reply_id).expect(409);
    const fresh = await preview(id);
    expect(fresh.cart.total).toBe(629);
    await respond(owner, id, fresh.reply_id, 'no').expect(200);
    await respond(owner, id, fresh.reply_id).expect(409);
    const expiring = await preview(id);
    await db
      .update(confirmations)
      .set({ expiresAt: sql`clock_timestamp() - interval '1 second'` })
      .where(eq(confirmations.id, expiring.reply_id));
    await respond(owner, id, expiring.reply_id).expect(409);
    expect(await db.$count(orders, eq(orders.sharedOrderId, id))).toBe(0);
  });

  it('requires a fresh second approval above ₹2,000, even after a change back to the same total', async () => {
    const { id, invite } = await create(3000);
    await join(friend, invite).expect(200);
    await set(owner, id, 'D0001', 6).expect(200);
    const first = await preview(id);
    const next = (await respond(owner, id, first.reply_id).expect(200)).body;
    expect(next.status).toBe('SECOND_CONFIRMATION_REQUIRED');
    expect(next.reply_id).not.toBe(first.reply_id);
    await respond(owner, id, first.reply_id).expect(409);
    await respond(friend, id, next.reply_id).expect(403);
    await set(friend, id, 'D0013').expect(200);
    await set(friend, id, 'D0013', 0, 1).expect(200);
    await respond(owner, id, next.reply_id).expect(409);
    const again = await preview(id);
    const second = (await respond(owner, id, again.reply_id).expect(200)).body;
    expect(second.status).toBe('SECOND_CONFIRMATION_REQUIRED');
    const attempts = await Promise.all([
      respond(owner, id, second.reply_id),
      respond(owner, id, second.reply_id),
    ]);
    expect(
      attempts.map((r) => r.status).sort((a: number, b: number) => a - b),
    ).toEqual([200, 409]);
    expect(await db.$count(orders, eq(orders.sharedOrderId, id))).toBe(1);
  });

  it('keeps personal carts and My usual separate, then closes the link and limits tracking to the owner', async () => {
    await owner.post('/api/cart/items').send({ dish_id: 'D0005' }).expect(200);
    for (let i = 0; i < 2; i++) {
      const { id, invite } = await create();
      await join(friend, invite).expect(200);
      await set(friend, id, 'D0013').expect(200);
      const previewed = await preview(id);
      const placed = (await respond(owner, id, previewed.reply_id).expect(200))
        .body;
      expect(placed.status).toBe('PLACED');
      expect(
        (await owner.get('/api/orders').expect(200)).body.orders[0],
      ).toMatchObject({
        group: true,
        order_id: placed.order_id,
        total: previewed.cart.total,
      });
      expect((await friend.get('/api/orders').expect(200)).body.orders).toEqual(
        [],
      );
      expect((await view(friend, id)).order_id).toBeUndefined();
      await friend.get('/api/orders/' + placed.order_id).expect(404);
      await friend
        .post('/api/orders/' + placed.order_id + '/cancel')
        .expect(404);
      await owner.get('/api/orders/' + placed.order_id).expect(200);
      await join(other, invite).expect(409);
      await set(friend, id, 'D0013', 2, 1).expect(409);
    }
    expect(
      (await owner.get('/api/cart').expect(200)).body.items[0].dish_id,
    ).toBe('D0005');
    const usual = await owner
      .post('/api/genie/chat')
      .send({ message: 'my usual' })
      .expect(200);
    expect(usual.body.reply).toContain('at least two orders');
  });
});
