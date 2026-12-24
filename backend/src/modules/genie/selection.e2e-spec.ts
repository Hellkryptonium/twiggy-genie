import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { user } from '@twiggy/database';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../../app.module.js';
import { configureApp } from '../../configure-app.js';
import { Database } from '../../database/database.service.js';
import { GeminiService } from './gemini.js';

describe('Delhi dish selections', () => {
  let app: INestApplication;
  const email = randomUUID() + '@example.com';
  const model = vi.fn();
  let web: ReturnType<typeof request.agent>;
  const send = async (message: string, reply_to?: string) =>
    (await web.post('/api/genie/chat').send({ message, reply_to }).expect(200))
      .body;
  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(GeminiService)
      .useValue({ turn: model })
      .compile();
    app = mod.createNestApplication();
    configureApp(app);
    await app.init();
    web = request.agent(app.getHttpServer());
    await web
      .post('/api/auth/sign-up/email')
      .send({ name: 'Test', email, password: randomUUID() })
      .expect(200);
    await web
      .put('/api/profile')
      .send({
        city: 'Delhi',
        diet: 'nonveg',
        budget: 300,
        allergens: ['dairy', 'gluten', 'tree_nut'],
        address: 'Test street',
      })
      .expect(200);
  });
  afterAll(async () => {
    try {
      await app.get(Database).db.delete(user).where(eq(user.email, email));
    } finally {
      await app.close();
    }
  });
  afterEach(async () => {
    for (const item of (await web.get('/api/cart')).body.items)
      await web.delete('/api/cart/items/' + item.dish_id).expect(200);
  });

  it('replays the reported ranking and selects the second dish without another model turn', async () => {
    expect(await send('Find a dosa')).toMatchObject({
      status: 'UNAVAILABLE',
      can_browse: true,
    });
    expect((await send('Get the first one')).status).toBe('CLARIFY');
    model
      .mockResolvedValueOnce({
        content: {
          role: 'model',
          parts: ['R009', 'R003'].map((restaurant_id) => ({
            functionCall: { name: 'get_menu', args: { restaurant_id } },
          })),
        },
      })
      .mockResolvedValueOnce({
        content: { role: 'model', parts: [{ text: 'D0207 D0052' }] },
      });
    const options = await send('what do u think I should eat');
    expect(options.dishes.map((d: { id: string }) => d.id)).toEqual([
      'D0207',
      'D0052',
    ]);
    const preview = await send('second one');
    expect(preview).toMatchObject({
      status: 'PREVIEW',
      cart: { total: 231, items: [{ dish_id: 'D0052' }] },
    });
    expect(model).toHaveBeenCalledTimes(2);
  });

  it.each(['2', 'yes 1', 'Add D0052'])(
    'rechecks the displayed ID for %s and stops at preview',
    async (message) => {
      const list = await send('Kung Pao Chicken');
      expect(list.status).toBe('MATCHES');
      const selected =
        message === '2'
          ? list.dishes[1]
          : message === 'yes 1'
            ? list.dishes[0]
            : list.dishes.find((d: { id: string }) => d.id === 'D0052');
      expect(selected).toBeDefined();
      const result = await send(message);
      expect(result).toMatchObject({
        status: 'PREVIEW',
        cart: { items: [{ dish_id: selected.id }] },
      });
      expect(result.usage).toEqual([]);
    },
  );

  it('rejects stale cards, enforces the budget and removes an exact cart line', async () => {
    const list = await send('Kung Pao Chicken');
    expect((await send('Add D0207')).status).toBe('CLARIFY');
    const id = list.dishes[0].id;
    const preview = await send('Add ' + id);
    expect((await send('Set ' + id + ' to 2')).status).toBe('BLOCKED');
    expect((await send('yes', preview.reply_id)).status).toBe('STALE');
    expect((await send('Remove ' + id)).cart.total).toBe(0);
  });

  it('distinguishes vague browsing from an explicit request to choose and add', async () => {
    expect((await send('Give me anything')).status).toBe('CLARIFY');
    const result = await send('just give me anything and put it in the cart');
    expect(result.status).toBe('PREVIEW');
    expect(result.cart.total).toBeLessThanOrEqual(300);
    for (const excluded of ['dairy', 'gluten', 'tree_nut'])
      expect(result.cart.items[0].allergens).not.toContain(excluded);
    expect(result.usage).toEqual([]);
  });
});
