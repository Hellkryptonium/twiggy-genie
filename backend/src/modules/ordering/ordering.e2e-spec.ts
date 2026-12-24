import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { profiles, confirmations, orders } from '@twiggy/database';
import { createHash } from 'node:crypto';
import { eq, inArray, sql } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../../app.module.js';
import { configureApp } from '../../configure-app.js';
import { Database } from '../../database/database.service.js';

describe('Ordering over HTTP', () => {
  let app: INestApplication<App>;
  let db: Database['db'];
  const hashes: string[] = [];
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication();
    configureApp(app);
    await app.listen(0, '127.0.0.1');
    db = app.get(Database).db;
  });
  afterAll(async () => {
    try {
      await db.delete(profiles).where(inArray(profiles.tokenHash, hashes));
    } finally {
      await app.close();
    }
  });

  async function shopper(budget = 1000, city = 'Bengaluru', diet = 'veg') {
    const api = request(app.getHttpServer());
    const { body } = await api
      .post('/api/eval/token')
      .send({
        budget,
        city,
        diet,
        allergens: city === 'Pune' ? [] : ['peanut'],
      })
      .expect(200);
    hashes.push(createHash('sha256').update(body.token).digest('hex'));
    const auth = (test: request.Test) =>
      test.auth(body.token, { type: 'bearer' });
    const post = (path: string, input: object = {}) =>
      auth(api.post('/api/' + path)).send(input);
    return {
      post,
      events: async (id: string, lastId?: string) =>
        fetch((await app.getUrl()) + '/api/orders/' + id + '/events', {
          headers: {
            Authorization: 'Bearer ' + body.token,
            ...(lastId && { 'Last-Event-ID': lastId }),
          },
          signal: AbortSignal.timeout(10000),
        }),
      preview: () => post('orders/preview'),
      track: (id: string) => auth(api.get('/api/orders/' + id)),
      cancel: (id: string) => post('orders/' + id + '/cancel'),
      place: (confirmation_id: string, confirm_high_value = false) =>
        post('orders', { confirmation_id, confirm_high_value }),
      add: (dish_id: string, quantity = 1) =>
        post('cart/items', { dish_id, quantity }),
      view: () => auth(api.get('/api/cart')),
      edit: (dish: string, input: object) =>
        auth(api.patch('/api/cart/items/' + dish)).send(input),
      remove: (dish: string) => auth(api.delete('/api/cart/items/' + dish)),
    };
  }

  it('merges additions, sets quantities, swaps in one edit and isolates carts', async () => {
    const a = await shopper(),
      b = await shopper();
    await a.post('cart/items', { dish_id: 'D0001' }).expect(200);
    expect((await a.add('D0001').expect(200)).body).toMatchObject({
      total: 686,
      items: [{ quantity: 2 }],
    });
    expect((await b.view().expect(200)).body.items).toEqual([]);
    await b.remove('D0001').expect(404);
    await a.edit('D0001', { quantity: 3 }).expect(409);
    await a.edit('D0001', { replacement_dish_id: 'D0010' }).expect(409);
    expect((await a.view()).body.total).toBe(686);
    expect(
      (await a.edit('D0001', { replacement_dish_id: 'D0005' }).expect(200))
        .body,
    ).toMatchObject({ total: 572, items: [{ dish_id: 'D0005', quantity: 2 }] });
    await a.edit('D0005', { quantity: 1 }).expect(200);
    expect((await a.remove('D0005').expect(200)).body).toMatchObject({
      items: [],
      total: 0,
    });
  });

  it('rejects forbidden dishes, invalid quantities, mixed restaurants and cumulative overspend', async () => {
    const a = await shopper(500);
    await a.add('D0001', 0).expect(400);
    await a.add('D0001', 1.5).expect(400);
    await a.add('D9999').expect(404);
    await a.post('cart/items', { dish_id: 'D0001', price: 1 }).expect(400);
    for (const [id, reason] of [
      ['D0002', 'diet'],
      ['D0010', 'peanut'],
      ['D0301', 'closed'],
      ['D0026', 'city'],
    ])
      expect((await a.add(id).expect(409)).body.message).toContain(reason);
    await a.add('D0001').expect(200);
    await a.add('D0005').expect(409);
    await a.add('D0151').expect(409);
    expect((await a.view()).body.total).toBe(343);
    const jain = await shopper(500, 'Bengaluru', 'jain');
    await jain.add('D0001').expect(409);
    await jain.add('D0005').expect(200);
  });

  it('serializes simultaneous adds so the budget cannot be overspent', async () => {
    const a = await shopper(500);
    const results = await Promise.all([a.add('D0001'), a.add('D0001')]);
    expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([
      200, 409,
    ]);
    expect((await a.view()).body.total).toBe(343);
  });

  it('prices a nonempty preview, uses the slowest prep time and keeps one expiring ID', async () => {
    const a = await shopper();
    await a.preview().expect(409);
    await a.add('D0001', 2).expect(200);
    const cart = (await a.add('D0005').expect(200)).body;
    const first = (await a.preview().expect(200)).body;
    expect(first.cart).toEqual(cart);
    expect(first.cart.total).toBe(972);
    expect(first.cart.eta_minutes).toBe(51);
    expect(Date.parse(first.expires_at)).toBeGreaterThan(Date.now());
    const next = (await a.preview().expect(200)).body;
    expect(next.confirmation_id).not.toBe(first.confirmation_id);
    expect(
      await db.$count(
        confirmations,
        eq(confirmations.id, first.confirmation_id),
      ),
    ).toBe(0);
    await a.remove('D0005').expect(200);
    expect(
      await db.$count(
        confirmations,
        eq(confirmations.id, next.confirmation_id),
      ),
    ).toBe(0);
  });

  it('rejects absent, foreign, superseded, stale, expired and reused confirmations', async () => {
    const a = await shopper(),
      b = await shopper();
    await a.add('D0001').expect(200);
    await b.add('D0001').expect(200);
    await a.post('orders').expect(400);
    const preview = async () =>
      (await a.preview().expect(200)).body.confirmation_id;
    const old = await preview();
    const stale = await preview();
    await a.place(old).expect(409);
    await b.place(stale).expect(409);
    await a.edit('D0001', { quantity: 2 }).expect(200);
    await a.edit('D0001', { quantity: 1 }).expect(200);
    await a.place(stale).expect(409);
    const expired = await preview();
    await db
      .update(confirmations)
      .set({ expiresAt: new Date(0) })
      .where(eq(confirmations.id, expired));
    await a.place(expired).expect(409);
    const valid = await preview();
    const { body } = await a.place(valid).expect(200);
    expect(body.status).toBe('PLACED');
    expect(body.cart.total).toBe(343);
    await a.place(valid).expect(409);
    expect((await a.view()).body.items).toEqual([]);
    expect((await b.view()).body.total).toBe(343);
  });

  it('rechecks the current snapshot and leaves the cart intact on a price mismatch', async () => {
    const a = await shopper();
    await a.add('D0001').expect(200);
    const { cart, confirmation_id } = (await a.preview()).body;
    // Simulate a preview from an earlier price list without editing the shared catalogue.
    cart.items[0].unit_price = 100;
    await db
      .update(confirmations)
      .set({ cart })
      .where(eq(confirmations.id, confirmation_id));
    await a.place(confirmation_id).expect(409);
    expect((await a.view()).body.total).toBe(343);
  });

  it('creates exactly one order for concurrent retries', async () => {
    const a = await shopper();
    await a.add('D0001').expect(200);
    const { confirmation_id } = (await a.preview()).body;
    const [owner] = await db
      .select()
      .from(confirmations)
      .where(eq(confirmations.id, confirmation_id));
    const results = await Promise.all([
      a.place(confirmation_id),
      a.place(confirmation_id),
    ]);
    expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([
      200, 409,
    ]);
    expect(await db.$count(orders, eq(orders.profileId, owner.profileId))).toBe(
      1,
    );
  });

  it('requires two distinct approvals above INR 2000 and only one at the boundary', async () => {
    const a = await shopper(3000, 'Pune');
    await a.add('D0558', 20).expect(200);
    const exact = (await a.preview()).body;
    expect(exact.requires_second_confirmation).toBe(false);
    expect((await a.place(exact.confirmation_id)).body.status).toBe('PLACED');
    await a.add('D0558', 21).expect(200);
    const large = (await a.preview()).body;
    expect(large.requires_second_confirmation).toBe(true);
    await a.place(large.confirmation_id, true).expect(409);
    for (let i = 0; i < 2; i++) {
      const response = await a.place(large.confirmation_id).expect(200);
      expect(response.body.status).toBe('SECOND_CONFIRMATION_REQUIRED');
      expect(response.body.order_id).toBeUndefined();
    }
    expect((await a.view()).body.total).toBe(2100);
    expect(
      (await a.place(large.confirmation_id, true).expect(200)).body.status,
    ).toBe('PLACED');
    await a.place(large.confirmation_id, true).expect(409);
  });

  it('tracks only owned orders and keeps cancellation terminal across retries', async () => {
    const a = await shopper(),
      b = await shopper();
    await a.add('D0001').expect(200);
    const preview = await a.preview();
    const id = (await a.place(preview.body.confirmation_id)).body.order_id;
    await b.track(id).expect(404);
    await b.cancel(id).expect(404);
    expect((await a.track(id).expect(200)).body).toMatchObject({
      order_id: id,
      status: 'PLACED',
      can_cancel: true,
    });
    const results = await Promise.all([a.cancel(id), a.cancel(id)]);
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    expect(results[0].body.cancelled_at).toEqual(results[1].body.cancelled_at);
    await db
      .update(orders)
      .set({ placedAt: sql`now() - interval '3 minutes'` })
      .where(eq(orders.id, id));
    expect((await a.track(id)).body).toMatchObject({
      status: 'CANCELLED',
      can_cancel: false,
    });
  });

  it('rejects anonymous and foreign streams before opening SSE', async () => {
    const a = await shopper(),
      b = await shopper();
    await a.add('D0001');
    const id = (await a.place((await a.preview()).body.confirmation_id)).body
      .order_id;
    await request(app.getHttpServer())
      .get('/api/orders/' + id + '/events')
      .expect(401);
    expect((await b.events(id)).status).toBe(404);
    expect((await a.events('bad-id')).status).toBe(400);
  });

  it('pushes cancellation without a second request and ends the stream', async () => {
    const a = await shopper();
    await a.add('D0001');
    const order_id = (await a.place((await a.preview()).body.confirmation_id))
      .body.order_id;
    const stream = await a.events(order_id);
    expect(stream.headers.get('content-type')).toContain('text/event-stream');
    expect(stream.headers.get('cache-control')).toContain('no-store');
    expect(stream.headers.get('x-accel-buffering')).toBe('no');
    await a.cancel(order_id).expect(200);
    const frames = (await stream.text())
      .split('\n')
      .filter((line) => line.startsWith('data:'));
    expect(frames.map((line) => JSON.parse(line.slice(5)))).toEqual([
      { order_id, status: 'PLACED' },
      { order_id, status: 'CANCELLED' },
    ]);
  }, 15000);

  it('recovers the current database stage on reconnect and closes after delivery', async () => {
    const a = await shopper();
    await a.add('D0001');
    const id = (await a.place((await a.preview()).body.confirmation_id)).body
      .order_id;
    const first = await a.events(id);
    await first.body!.cancel();
    await db
      .update(orders)
      .set({ placedAt: sql`now() - interval '3 minutes'` })
      .where(eq(orders.id, id));
    const resumed = await a.events(id, '1');
    const text = await resumed.text();
    expect(text).toContain('DELIVERED');
    expect(text).not.toMatch(
      /PLACED|ACCEPTED|PREPARING|OUT_FOR_DELIVERY|cart|address/,
    );
  });

  it('derives lifecycle from persisted timestamps and rejects late cancellation', async () => {
    const a = await shopper();
    await a.add('D0001');
    const id = (await a.place((await a.preview()).body.confirmation_id)).body
      .order_id;
    for (const [seconds, status] of [
      [20, 'ACCEPTED'],
      [60, 'PREPARING'],
      [95, 'OUT_FOR_DELIVERY'],
      [125, 'DELIVERED'],
    ] as const) {
      await db
        .update(orders)
        .set({ placedAt: sql`now() - ${seconds} * interval '1 second'` })
        .where(eq(orders.id, id));
      const result = await a.track(id).expect(200);
      expect(result.body).toMatchObject({
        status,
        can_cancel: seconds < 45,
        cart: { total: 343 },
      });
      if (seconds >= 45) await a.cancel(id).expect(409);
    }
  });
});
