import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { profiles, user } from '@twiggy/database';
import { createHash, randomUUID } from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../../app.module.js';
import { configureApp } from '../../configure-app.js';
import { Database } from '../../database/database.service.js';

describe('Identity over HTTP', () => {
  let app: INestApplication<App>;
  const profile = {
    diet: 'veg',
    allergens: ['peanuts', 'tree nuts', 'peanut'],
    budget: 500,
    city: 'Bengaluru',
  };
  const emails: string[] = [];
  const hashes: string[] = [];
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication();
    configureApp(app);
    await app.init();
  });
  afterAll(async () => {
    const { db } = app.get(Database);
    try {
      await db.delete(user).where(inArray(user.email, emails));
      await db.delete(profiles).where(inArray(profiles.tokenHash, hashes));
    } finally {
      await app.close();
    }
  });

  it('isolates web sessions, requires an address, rotates bearer access and signs out', async () => {
    const api = app.getHttpServer();
    const alice = request.agent(api);
    const bob = request.agent(api);
    const password = randomUUID();
    for (const client of [alice, bob]) {
      const email = randomUUID() + '@example.com';
      emails.push(email);
      await client
        .post('/api/auth/sign-up/email')
        .send({ email, password, name: 'Test' })
        .expect(200);
      await client.get('/api/profile').expect(404);
    }
    await alice.put('/api/profile').send(profile).expect(400);
    await alice
      .put('/api/profile')
      .send({ ...profile, address: 'A', lat: 12.96 })
      .expect(400);
    const data = { ...profile, address: 'A', lat: 12.96, lng: 77.58 };
    const saved = await alice.put('/api/profile').send(data).expect(200);
    expect(saved.body).toMatchObject({
      ...data,
      allergens: ['peanut', 'tree_nut'],
    });
    await bob
      .put('/api/profile')
      .send({ ...data, id: saved.body.id })
      .expect(400);
    await bob
      .put('/api/profile')
      .send({ ...data, address: 'B' })
      .expect(200);
    expect((await bob.get('/api/profile').expect(200)).body.address).toBe('B');
    expect((await alice.get('/api/profile').expect(200)).body.address).toBe(
      'A',
    );
    const first = await alice.post('/api/profile/token').expect(200);
    const second = await alice.post('/api/profile/token').expect(200);
    await request(api)
      .get('/api/profile')
      .auth(first.body.token, { type: 'bearer' })
      .expect(401);
    await request(api)
      .get('/api/profile')
      .auth(second.body.token, { type: 'bearer' })
      .expect(200, saved.body);
    await alice.post('/mcp').send({}).expect(401);
    await alice.get('/api/restaurants/R001/menu').expect(200);
    await alice.post('/api/cart/items').send({ dish_id: 'D0001' }).expect(200);
    const { body: preview } = await alice
      .post('/api/orders/preview')
      .send({})
      .expect(200);
    await alice
      .put('/api/profile')
      .send({ ...data, address: 'New address' })
      .expect(200);
    await alice
      .post('/api/orders')
      .send({ confirmation_id: preview.confirmation_id })
      .expect(409);
    const updated = await alice
      .put('/api/profile')
      .send({ ...profile, address: 'Updated', budget: 100 })
      .expect(200);
    expect(updated.body).toMatchObject({
      id: saved.body.id,
      lat: null,
      lng: null,
    });
    expect((await alice.get('/api/cart')).body.checkout_ready).toBe(false);
    await alice.post('/api/orders/preview').send({}).expect(409);
    await alice.delete('/api/cart/items/D0001').expect(200);
    await request(api)
      .get('/api/profile')
      .auth(second.body.token, { type: 'bearer' })
      .expect(200, updated.body);
    await request(api)
      .get('/api/restaurants?min_price=101')
      .auth(second.body.token, { type: 'bearer' })
      .expect(200, { restaurants: [] });
    await alice.post('/api/auth/sign-out').send({}).expect(200);
    await alice.get('/api/profile').expect(401);
    await alice
      .post('/api/auth/sign-in/email')
      .send({ email: emails[0], password: randomUUID() })
      .expect(401);
    await alice
      .post('/api/auth/sign-in/email')
      .send({ email: emails[0], password })
      .expect(200);
    await alice.get('/api/profile').expect(200, updated.body);
  }, 15000);

  it('creates fresh evaluation identities, rejects expired credentials and disallows bearer profile edits', async () => {
    const api = request(app.getHttpServer());
    const ids = new Set<string>();
    for (const diet of ['veg', 'veg', 'jain', 'eggetarian', 'nonveg']) {
      const response = await api
        .post('/api/eval/token')
        .send({ ...profile, diet })
        .expect(200);
      expect(response.body).toEqual({ token: expect.any(String) });
      const { token } = response.body;
      const hash = createHash('sha256').update(token).digest('hex');
      hashes.push(hash);
      const result = await api
        .get('/api/profile')
        .auth(token, { type: 'bearer' })
        .expect(200);
      expect(result.body).toMatchObject({
        diet,
        allergens: ['peanut', 'tree_nut'],
        budget: 500,
      });
      expect(result.body).not.toHaveProperty('tokenHash');
      ids.add(result.body.id);
      await api
        .put('/api/profile')
        .auth(token, { type: 'bearer' })
        .send({ ...profile, address: 'B' })
        .expect(401);
      await app
        .get(Database)
        .db.update(profiles)
        .set({ tokenExpiresAt: new Date(0) })
        .where(eq(profiles.tokenHash, hash));
      await api.get('/api/profile').auth(token, { type: 'bearer' }).expect(401);
    }
    expect(ids.size).toBe(5);
  });

  it('rejects unknown constraints, invalid budgets, impersonation and cross-origin requests', async () => {
    const api = request(app.getHttpServer());
    for (const bad of [
      { diet: 'anything' },
      { allergens: ['unknown'] },
      { budget: -1 },
      { city: 'missing' },
      { userId: 'someone' },
    ]) {
      await api
        .post('/api/eval/token')
        .send({ ...profile, ...bad })
        .expect(400);
    }
    await api
      .post('/api/eval/token')
      .set('Origin', 'https://example.org')
      .send(profile)
      .expect(403);
  });
});
