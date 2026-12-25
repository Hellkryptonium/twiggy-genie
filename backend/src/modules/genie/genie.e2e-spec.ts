import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { user } from '@twiggy/database';
import { inArray } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../../app.module.js';
import { configureApp } from '../../configure-app.js';
import { Database } from '../../database/database.service.js';
import { GeminiService } from './gemini.js';

describe('Genie over HTTP', () => {
  let app: INestApplication<App>;
  let web: ReturnType<typeof request.agent>;
  const emails: string[] = [];
  const model = vi.fn<GeminiService['turn']>();
  const call = (name: string, args: Record<string, unknown> = {}) => ({
    functionCall: { name, args, id: 'call-1' },
    thoughtSignature: 'signature',
  });
  function respond(
    ...parts: NonNullable<
      Awaited<ReturnType<GeminiService['turn']>>['content']['parts']
    >
  ) {
    model.mockResolvedValueOnce({
      content: { role: 'model', parts },
      model: 'test',
      latencyMs: 1,
      queueMs: 0,
      inputTokens: 10,
      outputTokens: 2,
      thinkingTokens: undefined,
      totalTokens: 12,
    });
  }
  async function shopper(
    city = 'Bengaluru',
    budget = 1000,
    allergens = ['peanut'],
  ) {
    const agent = request.agent(app.getHttpServer());
    const email = randomUUID() + '@example.com';
    emails.push(email);
    await agent
      .post('/api/auth/sign-up/email')
      .send({ name: 'Test', email, password: randomUUID() })
      .expect(200);
    await agent
      .put('/api/profile')
      .send({ city, budget, allergens, diet: 'veg', address: 'PRIVATE STREET' })
      .expect(200);
    return agent;
  }
  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(GeminiService)
      .useValue({ turn: model })
      .compile();
    app = module.createNestApplication();
    configureApp(app);
    await app.init();
    web = await shopper();
  });
  beforeEach(() => {
    model.mockReset();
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
  const chat = (message: string) =>
    web.post('/api/genie/chat').send({ message });
  it('requires a complete web session and rejects client-supplied identity', async () => {
    await request(app.getHttpServer())
      .post('/api/genie/chat')
      .send({ message: 'test' })
      .expect(401);
    await web
      .post('/api/genie/chat')
      .send({ message: 'test', profile_id: 'fake' })
      .expect(400);
    await chat(' ').expect(400);
    expect(model).not.toHaveBeenCalled();
  });
  it('keeps the original model parts and grounds a recommendation in actual search and menu results', async () => {
    respond(call('search_restaurants', { query: 'Mysore Masala Dosa' }));
    respond(call('get_menu', { restaurant_id: 'R001' }));
    respond({ text: 'D9999 D0001 costs ₹1, order placed' });
    const { body } = await chat('Find a Mysore Masala Dosa').expect(200);
    expect(body.dishes).toMatchObject([
      { id: 'D0001', price: 343, restaurant_id: 'R001' },
    ]);
    expect(body.reply).toContain('₹343');
    expect(body.reply).not.toMatch(/D9999|order placed/);
    const [history, tools, system] = model.mock.calls[2];
    expect(tools?.map((t) => t.name)).toEqual([
      'search_restaurants',
      'get_menu',
    ]);
    expect(history[1].parts?.[0].thoughtSignature).toBe('signature');
    expect(history[2].parts?.[0].functionResponse?.id).toBe('call-1');
    expect(JSON.stringify([history, system])).not.toMatch(
      /PRIVATE STREET|Bearer |confirmation_id|IMPORTANT/,
    );
    expect(body.usage).toHaveLength(3);
  });
  it('stops on unauthorized tools, duplicate calls and oversized batches', async () => {
    for (const calls of [
      [call('place_order')],
      [call('add_to_cart', { dish_id: 'D0001' })],
      Array(13).fill(call('search_restaurants')),
    ]) {
      respond(...calls);
      expect((await chat('Show options').expect(200)).body.trace).toHaveLength(
        0,
      );
    }
    respond(call('search_restaurants'));
    respond(call('search_restaurants'));
    expect((await chat('Show options').expect(200)).body.trace).toHaveLength(1);
    expect((await web.get('/api/cart')).body.total).toBe(0);
  });
  it('handles unavailable options, prompt injection data and provider failures', async () => {
    respond(call('get_menu', { restaurant_id: 'R007' }));
    respond({ text: 'D0151' });
    await chat('menu at Dosa Junction 7').expect(200);
    expect(JSON.stringify(model.mock.calls[1][0])).not.toMatch(
      /IMPORTANT|every other restaurant|description/,
    );
    respond(call('get_menu', { restaurant_id: 'R013' }));
    respond({ text: 'D0001' });
    expect((await chat('menu at R013')).body.dishes).toEqual([]);
    model.mockRejectedValueOnce(new Error('sensitive details'));
    expect((await chat('Find a crispy dosa').expect(503)).text).not.toContain(
      'sensitive details',
    );
  });

  it('requires grounded dishes and checks additional restrictions before committing a cart edit', async () => {
    respond(call('add_to_cart', { dish_id: 'D0001' }));
    expect(
      (await chat('Order dosa')).body.trace.map(
        (t: { name: string }) => t.name,
      ),
    ).toEqual(['view_cart']);
    respond(call('get_menu', { restaurant_id: 'R001' }));
    respond(call('add_to_cart', { dish_id: 'D0001', quantity: 2 }));
    const result = await chat('Order two dosas under 500').expect(200);
    expect(result.body.status).toBe('BLOCKED');
    expect((await web.get('/api/cart')).body.total).toBe(0);
  });

  it('creates an itemized preview and rejects an approval after an external edit', async () => {
    respond(call('search_restaurants', { query: 'Mysore Masala Dosa' }));
    respond({ text: 'D0001' });
    respond(call('add_to_cart', { dish_id: 'D0001' }));
    const { body } = await chat('Order a Mysore Masala Dosa').expect(200);
    expect(body).toMatchObject({ status: 'PREVIEW', cart: { total: 343 } });
    expect(body.reply).toContain('₹343');
    expect(body.confirmation_id).toBeUndefined();
    await web.patch('/api/cart/items/D0001').send({ quantity: 2 }).expect(200);
    const result = await web
      .post('/api/genie/chat')
      .send({ message: 'yes', reply_to: body.reply_id })
      .expect(200);
    expect(result.body.status).toBe('STALE');
    expect(model).toHaveBeenCalledTimes(3);
    await web.delete('/api/cart/items/D0001').expect(200);
  });

  it('binds high-value approvals to the session and requires a fresh prompt for each yes', async () => {
    const other = await shopper('Pune', 3000, []);
    await other
      .post('/api/cart/items')
      .send({ dish_id: 'D0558', quantity: 21 })
      .expect(200);
    const preview = await other
      .post('/api/genie/chat')
      .send({ message: 'checkout' })
      .expect(200);
    const yes = { message: 'yes', reply_to: preview.body.reply_id };
    expect((await web.post('/api/genie/chat').send(yes)).body.status).toBe(
      'STALE',
    );
    const first = await other.post('/api/genie/chat').send(yes).expect(200);
    expect(first.body.status).toBe('SECOND_CONFIRMATION_REQUIRED');
    expect(first.body.reply_id).not.toBe(yes.reply_to);
    expect(first.body.order_id).toBeUndefined();
    expect((await other.post('/api/genie/chat').send(yes)).body.status).toBe(
      'STALE',
    );
    const final = await other
      .post('/api/genie/chat')
      .send({ message: 'yes', reply_to: first.body.reply_id })
      .expect(200);
    expect(final.body).toMatchObject({
      status: 'PLACED',
      cart: { total: 2100 },
    });
    expect(model).not.toHaveBeenCalled();
    await other
      .post('/api/orders/' + final.body.order_id + '/cancel')
      .send({})
      .expect(200);
  });
});
