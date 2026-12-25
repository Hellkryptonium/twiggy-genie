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

describe('Follow-ups through Genie and MCP', () => {
  let app: INestApplication<App>;
  const model = vi.fn();
  const emails: string[] = [];
  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(GeminiService)
      .useValue({ turn: model })
      .compile();
    app = mod.createNestApplication();
    configureApp(app);
    await app.init();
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
    const prefs = {
      diet: 'veg',
      city: 'Bengaluru',
      budget: 1000,
      allergens: ['peanut'],
      address: 'Private street',
    };
    await web.put('/api/profile').send(prefs).expect(200);
    const chat = async (message: string, reply_to?: string) =>
      (
        await web
          .post('/api/genie/chat')
          .send({ message, reply_to })
          .expect(200)
      ).body;
    return { web, prefs, chat };
  }
  function menu(ids: string) {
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
  beforeEach(() => {
    model.mockReset();
  });

  it('rechecks the displayed choice, carries the budget into edits and invalidates the old preview', async () => {
    const { web, prefs, chat } = await shopper();
    menu('D0001 D0005');
    await chat('Find something under 600, no dairy');
    await chat('view cart');
    const first = await chat('Get the second one');
    expect(first.cart.items).toMatchObject([{ dish_id: 'D0005', quantity: 1 }]);
    expect(first.trace.map((s: { name: string }) => s.name)).toEqual([
      'view_cart',
      'get_menu',
      'add_to_cart',
      'preview_order',
    ]);
    const edit = await chat('Yes, but make it two', first.reply_id);
    expect(edit).toMatchObject({ status: 'PREVIEW', cart: { total: 572 } });
    expect(edit.reply_id).not.toBe(first.reply_id);
    expect((await chat('yes', first.reply_id)).status).toBe('STALE');
    expect((await chat('make it three', edit.reply_id)).status).toBe('BLOCKED');
    expect((await web.get('/api/cart')).body.total).toBe(572);
    expect((await chat('yes', edit.reply_id)).status).toBe('STALE');
    expect(model).toHaveBeenCalledTimes(2);
    await web.delete('/api/cart/items/D0005').expect(200);
    await web
      .put('/api/profile')
      .send({ ...prefs, budget: 500 })
      .expect(200);
    await web.post('/api/cart/items').send({ dish_id: 'D0001' }).expect(200);
    model.mockReset();
    menu('D0001 D0005');
    const list = await chat('Find something under 600, no dairy');
    expect(list.dishes.map((dish: { id: string }) => dish.id)).toContain(
      'D0005',
    );

    const blocked = await chat('Get the second one');
    expect(blocked.status).toBe('CLARIFY');
    expect(blocked.reply).toMatch(/₹343.*₹157.*₹500/);
    expect((await web.get('/api/cart')).body.total).toBe(343);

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
        content: {
          role: 'model',
          parts: [
            {
              functionCall: {
                name: 'add_to_cart',
                args: { dish_id: 'D0005', quantity: 1 },
              },
            },
          ],
        },
      });
    const modelAdd = await chat('Order something from my current restaurant');
    expect(modelAdd.status).toBe('CLARIFY');
    expect(modelAdd.reply).toMatch(/₹157.*₹500/);
    expect(modelAdd.trace.map((step: { name: string }) => step.name)).toEqual([
      'view_cart',
      'get_menu',
    ]);
    expect((await web.get('/api/cart')).body.total).toBe(343);
    await web.delete('/api/cart/items/D0001').expect(200);
  });

  it('asks once about multiple lines and performs a milder swap without changing the quantity', async () => {
    const { web, chat } = await shopper();
    await web.post('/api/cart/items').send({ dish_id: 'D0001' }).expect(200);
    await web.post('/api/cart/items').send({ dish_id: 'D0005' }).expect(200);
    const question = await chat('make it two');
    expect(question.status).toBe('CLARIFY');
    expect(question.reply.match(/\?/g)).toHaveLength(1);
    expect((await web.get('/api/cart')).body.total).toBe(629);
    const changed = await chat('the dosa');
    expect(changed.cart.total).toBe(972);
    const swap = await chat(
      'swap the dosa for something less spicy',
      changed.reply_id,
    );
    expect(swap.status).toBe('PREVIEW');
    expect(
      swap.cart.items.every((i: { spice_level: number }) => i.spice_level < 4),
    ).toBe(true);
    expect(
      swap.cart.items.reduce(
        (sum: number, i: { quantity: number }) => sum + i.quantity,
        0,
      ),
    ).toBe(3);
    expect((await chat('yes', changed.reply_id)).status).toBe('STALE');
    expect(
      (await chat('remove the idli sambar', swap.reply_id)).status,
    ).toMatch(/PREVIEW|CART/);
    expect(model).not.toHaveBeenCalled();
  });

  it('rejects an outdated recommendation and starts a new request without clearing the profile', async () => {
    const { web, prefs, chat } = await shopper();
    menu('D0001 D0005');
    await chat('Show dishes under 400');
    expect((await chat('get that')).status).toBe('CLARIFY');
    await web
      .put('/api/profile')
      .send({ ...prefs, diet: 'jain' })
      .expect(200);
    expect((await chat('the first one')).status).toBe('UNAVAILABLE');
    expect((await web.get('/api/cart')).body.total).toBe(0);
    expect((await chat('new chat')).status).toBe('RESET');
    expect((await web.get('/api/genie/history')).body.constraints).toEqual({});
    expect((await web.get('/api/profile')).body.diet).toBe('jain');
    expect((await chat('get the second one')).status).toBe('CLARIFY');
    menu('D0005');
    await chat('idli for breakfast please');
    const contents = model.mock.calls[2][0];
    expect(contents[0].parts[0].text).toBe('get the second one');
    expect(JSON.stringify(contents)).not.toMatch(
      /under 400|Private street|reply_id|confirmation_id/,
    );
  });
});
