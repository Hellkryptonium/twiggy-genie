import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { user } from '@twiggy/database';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import restaurants from '../../../../twiggy_genie_v1/restaurants.json' with { type: 'json' };
import { AppModule } from '../../app.module.js';
import { configureApp } from '../../configure-app.js';
import { Database } from '../../database/database.service.js';
import { GeminiService } from './gemini.js';

describe('Direct MCP browsing', () => {
  let app: INestApplication<App>;
  const email = randomUUID() + '@example.com';
  const model = vi.fn();
  let web: ReturnType<typeof request.agent>;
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
  });

  afterAll(async () => {
    try {
      await app.get(Database).db.delete(user).where(eq(user.email, email));
    } finally {
      await app.close();
    }
  });
  const profile = (
    diet: string,
    allergens: string[] = [],
    city = 'Bengaluru',
  ) =>
    web
      .put('/api/profile')
      .send({
        diet,
        city,
        allergens,
        budget: 1000,
        address: 'Test',
      })
      .expect(200);
  const send = async (message: string) =>
    (await web.post('/api/genie/chat').send({ message }).expect(200)).body;
  it('shows all 18 Delhi listings once without relaxing the non-veg request or profile', async () => {
    const other = request.agent(app.getHttpServer());
    const secondEmail = randomUUID() + '@example.com';
    try {
      const send = async (message: string) =>
        (await other.post('/api/genie/chat').send({ message }).expect(200))
          .body;
      await other
        .post('/api/auth/sign-up/email')
        .send({ name: 'Test', email: secondEmail, password: randomUUID() })
        .expect(200);
      await other
        .put('/api/profile')
        .send({
          city: 'Delhi',
          diet: 'nonveg',
          budget: 300,
          allergens: ['dairy', 'gluten', 'tree_nut'],
          address: 'Test',
        })
        .expect(200);
      const ids = new Set<string>();
      const names = new Set<string>();
      for (let page = 0; page < 6; page++) {
        const turn = await send(page ? 'Show more' : 'something non veg');
        expect(turn).toMatchObject({
          status: 'MATCHES',
          trace: [{ name: 'search_restaurants', ok: true }],
          usage: [],
        });
        expect(turn.can_show_more).toBe(page < 5);
        if (page) expect(turn.reply).toContain('other versions');
        expect(turn.dishes).toHaveLength(3);
        for (const dish of turn.dishes) {
          expect(ids.has(dish.id)).toBe(false);
          ids.add(dish.id);
          names.add(dish.name.split(' (')[0]);
          expect(dish.veg_type).toBe('nonveg');
          expect(dish.price).toBeLessThanOrEqual(300);
          expect(dish.allergens).not.toContain('dairy');
          expect(dish.allergens).not.toContain('tree_nut');
          expect(dish.allergens).not.toContain('gluten');
        }
        expect(names.size).toBe(3);
      }
      expect(await send('more')).toMatchObject({
        status: 'UNAVAILABLE',
        dishes: [],
        usage: [],
      });
      const state = (await other.get('/api/genie/history')).body;
      expect(state).toMatchObject({ pending: null, cart: { items: [] } });
      expect(state.turns[0].can_show_more).toBe(true);
      expect(state.turns[1].dishes).toHaveLength(3);
      expect((await send('something non veg')).dishes).toEqual(
        state.turns[0].dishes,
      );
      await other
        .put('/api/profile')
        .send({
          city: 'Delhi',
          diet: 'veg',
          budget: 300,
          allergens: [],
          address: 'Test',
        })
        .expect(200);
      expect((await send('more')).dishes).toEqual([]);
      expect((await send('Show me non-vegetarian food')).dishes).toEqual([]);
      expect(model).not.toHaveBeenCalled();
    } finally {
      await app
        .get(Database)
        .db.delete(user)
        .where(eq(user.email, secondEmail));
    }
  });

  describe('shared shopper', () => {
    beforeEach(async () => {
      await profile('nonveg');
      await send('new chat');
    });
    afterEach(() => expect(model).not.toHaveBeenCalled());

    it('keeps dietary and price limits across direct searches and previews only after a selection', async () => {
      await profile('veg');
      const meal = await send('A vegetarian dinner without dairy under 350');
      const options = await send('Find a dosa');
      // At this price only two Bengaluru restaurants have eligible dosas.
      expect(
        options.dishes
          .slice(0, 2)
          .map((d: { restaurant_name: string }) => d.restaurant_name),
      ).toEqual(['Chaat Hub 1', 'Sweet Corner 85']);
      expect(
        new Set(
          options.dishes.map(
            (d: { restaurant_id: string; name: string }) =>
              d.restaurant_id + ':' + d.name,
          ),
        ).size,
      ).toBe(3);
      const names = new Set<string>();
      for (const dish of meal.dishes) {
        const restaurant = restaurants.find((r) => r.id === dish.restaurant_id);
        expect(restaurant?.cuisine).not.toBe('Desserts');
        names.add(dish.name.split(' (')[0]);
      }
      expect(names.size).toBe(meal.dishes.length);
      for (const result of [meal, options]) {
        expect(result).toMatchObject({
          status: 'MATCHES',
          usage: [],
          trace: [{ name: 'search_restaurants', ok: true }],
        });
        expect(result.dishes.length).toBeGreaterThan(0);
        for (const dish of result.dishes) {
          expect(dish.price).toBeLessThan(350);
          expect(dish.veg_type).toBe('veg');
          expect(dish.allergens).not.toContain('dairy');
        }
      }
      const first = options.dishes[0];
      expect(first.name).toMatch(/\bdosa\b/i);
      const state = (await web.get('/api/genie/history')).body;
      expect(state).toMatchObject({
        pending: null,
        cart: { items: [] },
        constraints: { max: 349, excluded: ['dairy'] },
      });
      expect(state.turns.at(-1).dishes).toEqual(options.dishes);
      const more = await send('more');
      expect(more.status).toBe('MATCHES');
      expect(
        more.dishes.every((dish: { id: string }) =>
          options.dishes.every((old: { id: string }) => old.id !== dish.id),
        ),
      ).toBe(true);
      expect(more.dishes.length).toBeGreaterThan(0);
      expect(await send('Get the first one')).toMatchObject({
        status: 'PREVIEW',
        cart: { items: [{ dish_id: more.dishes[0].id, quantity: 1 }] },
      });
      await web.delete('/api/cart/items/' + more.dishes[0].id).expect(200);
    });

    it('applies the requested Jain and gluten filters even on an unrestricted profile', async () => {
      const results = await send('Show me Jain food, gluten-free');
      expect(results.status).toBe('MATCHES');
      expect(results.dishes.length).toBeGreaterThan(0);
      for (const dish of results.dishes) {
        expect(dish).toMatchObject({ jain_friendly: true, veg_type: 'veg' });
        expect(dish.allergens).not.toContain('gluten');
      }
    });

    it('checks the live profile on repeated dish searches and clears obsolete choices', async () => {
      const message = 'Egg fried rice please';
      const results = await send(message);
      expect(results.status).toBe('MATCHES');
      expect(results.dishes[0].name).toMatch(/egg fried rice/i);
      await profile('nonveg', ['egg']);
      expect(await send(message)).toMatchObject({
        status: 'UNAVAILABLE',
        dishes: [],
        usage: [],
        reply: expect.stringContaining('egg in egg fried rice'),
        trace: [],
      });
      expect((await send('Get the first one')).status).toBe('CLARIFY');
      const alternatives = await send('Chinese food, I am allergic to soy');
      expect(alternatives.status).toBe('UNAVAILABLE');
      const more = await send('yes');
      expect(more.status).toBe('MATCHES');
      for (const dish of more.dishes) {
        expect(dish.allergens).not.toContain('egg');
        expect(dish.allergens).not.toContain('soy');
      }
      expect((await web.get('/api/genie/history')).body.cart.items).toEqual([]);
    });

    it('explains the F16.7 shellfish conflict and waits for permission to browse', async () => {
      await profile('nonveg', ['shellfish'], 'Chennai');
      const result = await send(
        'Could you find prawn curry for dinner? I am allergic to shellfish.',
      );
      expect(result).toMatchObject({
        status: 'UNAVAILABLE',
        dishes: [],
        trace: [],
        usage: [],
        reply: expect.stringMatching(
          /shellfish in prawn curry.*other dishes.*\?/i,
        ),
      });
      expect((await web.get('/api/genie/history')).body).toMatchObject({
        cart: { items: [] },
        pending: null,
        constraints: { excluded: ['shellfish'] },
      });
      const more = await send('yes');
      expect(more.status).toBe('MATCHES');
      expect(more.trace).toEqual([{ name: 'search_restaurants', ok: true }]);
      expect(more.dishes.length).toBeGreaterThan(0);
      for (const dish of more.dishes)
        expect(dish.allergens).not.toContain('shellfish');
      expect((await web.get('/api/cart')).body.items).toEqual([]);
    });

    it('honors a chat-only allergy across turns and preserves the existing cart', async () => {
      await web.post('/api/cart/items').send({ dish_id: 'D0001' }).expect(200);
      const first = await send(
        'Order prawn curry. I have a shellfish allergy.',
      );
      expect(first.status).toBe('UNAVAILABLE');
      expect((await send('Order crab masala')).reply).toMatch(
        /shellfish in crab masala/,
      );
      expect((await send('no')).status).toBe('DECLINED');
      const state = (await web.get('/api/genie/history')).body;
      expect(state).toMatchObject({
        pending: null,
        cart: { items: [{ dish_id: 'D0001', quantity: 1 }] },
      });
      await web.delete('/api/cart/items/D0001').expect(200);
    });
  });
});
