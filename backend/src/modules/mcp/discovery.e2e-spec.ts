import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { profiles, user } from '@twiggy/database';
import { inArray } from 'drizzle-orm';
import { createHash, randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../../app.module.js';
import { configureApp } from '../../configure-app.js';
import { Database } from '../../database/database.service.js';
import { menuOutput, searchOutput } from '../catalogue/contracts.js';
import { GenieTools } from '../genie/genie-tools.js';
import {
  cartOutput,
  previewOutput,
  placeOutput,
  orderOutput,
} from '../ordering/contracts.js';
import { verifyOrdering } from '../../../scripts/verify-mcp.js';
import {
  cityTravel,
  eligibleByRestaurant,
  searchArgs,
} from '../../../test/v1-search.js';
import dishes from '../../../../twiggy_genie_v1/dishes.json' with { type: 'json' };
import restaurants from '../../../../twiggy_genie_v1/restaurants.json' with { type: 'json' };
import intents from '../../../../twiggy_genie_v1/intents.json' with { type: 'json' };

describe('Authenticated discovery', () => {
  let app: INestApplication<App>;
  let url: URL;
  let token: string;
  const hashes: string[] = [];
  const emails: string[] = [];
  const clients: Client[] = [];
  async function issue(
    diet: string,
    budget: number | undefined,
    allergens: string[] = [],
    city = 'Bengaluru',
  ) {
    const res = await request(app.getHttpServer())
      .post('/api/eval/token')
      .send({ city, diet, allergens, budget })
      .expect(200);
    const value: string = res.body.token;
    hashes.push(createHash('sha256').update(value).digest('hex'));
    return value;
  }
  async function connect(value: string) {
    const client = new Client({ name: 'twiggy-test-client', version: '1.0.0' });
    clients.push(client);
    await client.connect(
      new StreamableHTTPClientTransport(url, {
        requestInit: { headers: { Authorization: 'Bearer ' + value } },
      }),
    );
    return client;
  }

  async function shopper() {
    const email = randomUUID() + '@example.com';
    emails.push(email);
    const web = request.agent(app.getHttpServer());
    const signup = await web
      .post('/api/auth/sign-up/email')
      .send({ email, password: randomUUID(), name: 'Test' })
      .expect(200);
    const cookies = [signup.headers['set-cookie']].flat();
    const cookie = cookies.map((value) => value.split(';')[0]).join('; ');
    const profile = {
      city: 'Bengaluru',
      diet: 'veg',
      allergens: ['peanut'],
      budget: 500,
      address: 'Test',
    };
    await web.put('/api/profile').send(profile).expect(200);
    return { web, profile, headers: { cookie } };
  }
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication();
    configureApp(app);
    await app.listen(0, '127.0.0.1');
    url = new URL('/mcp', await app.getUrl());
    token = await issue('veg', 500, ['peanuts']);
  });
  afterAll(async () => {
    try {
      await Promise.all(clients.map((client) => client.close()));
      await app
        .get(Database)
        .db.delete(user)
        .where(inArray(user.email, emails));
      await app
        .get(Database)
        .db.delete(profiles)
        .where(inArray(profiles.tokenHash, hashes));
    } finally {
      await app.close();
    }
  });

  it('requires a live web session for Genie even with a valid external token', async () => {
    const genie = app.get(GenieTools);
    const run = vi.fn();
    await expect(
      genie.withClient({ headers: { authorization: 'Bearer ' + token } }, run),
    ).rejects.toMatchObject({ status: 401 });
    expect(run).not.toHaveBeenCalled();
  });

  it('shares schemas, delivery coordinates and cart changes without rotating external access', async () => {
    const a = await shopper();
    // At the restaurant, ETA should equal prep time in both clients.
    const { lat, lng } = restaurants.find((r) => r.id === 'R001')!;
    const dish = dishes.find((d) => d.id === 'D0001')!;
    await a.web
      .put('/api/profile')
      .send({ ...a.profile, lat, lng })
      .expect(200);
    const issued = await a.web.post('/api/profile/token').expect(200);
    const external = await connect(issued.body.token);
    const genie = app.get(GenieTools);
    const menu = { name: 'get_menu', arguments: { restaurant_id: 'R001' } };
    const view = { name: 'view_cart', arguments: {} };
    await genie.withClient(a, async (internal) => {
      const { tools } = await internal.listTools();
      expect(tools).toHaveLength(10);
      expect(tools).toEqual((await external.listTools()).tools);
      const inside = await internal.callTool(menu);
      const { restaurant } = menuOutput.parse(inside.structuredContent);
      expect(restaurant.travel_minutes).toBe(0);
      expect(restaurant.dishes.find((d) => d.id === dish.id)?.eta_minutes).toBe(
        dish.prep_minutes,
      );
      expect(inside.structuredContent).toEqual(
        (await external.callTool(menu)).structuredContent,
      );
      const added = await internal.callTool({
        name: 'add_to_cart',
        arguments: { dish_id: 'D0001' },
      });
      expect(added.structuredContent).toMatchObject({
        total: 343,
        eta_minutes: dish.prep_minutes,
      });
      expect((await external.callTool(view)).structuredContent).toEqual(
        added.structuredContent,
      );
      const preview = await external.callTool({
        name: 'preview_order',
        arguments: {},
      });
      expect(previewOutput.parse(preview.structuredContent).cart).toEqual(
        added.structuredContent,
      );
    });
    await external.callTool({
      name: 'remove_from_cart',
      arguments: { dish_id: 'D0001' },
    });
    const empty = await genie.withClient(a, (client) => client.callTool(view));
    expect(empty.structuredContent).toMatchObject({ total: 0 });
    await genie.withClient(a, verifyOrdering);
    await a.web.post('/api/auth/sign-out').expect(200);
    await expect(
      genie.withClient(a, (client) => client.listTools()),
    ).rejects.toMatchObject({
      status: 401,
    });
  }, 15000);

  it('isolates concurrent Genie clients and reloads the profile on the next turn', async () => {
    const [a, b] = await Promise.all([shopper(), shopper()]);
    const genie = app.get(GenieTools);
    const add = (client: Client) =>
      client.callTool({ name: 'add_to_cart', arguments: { dish_id: 'D0001' } });
    const [one, two] = await Promise.all([
      genie.withClient(a, add),
      genie.withClient(b, add),
    ]);
    expect(one.structuredContent).toMatchObject({ total: 343 });
    expect(two.structuredContent).toMatchObject({ total: 343 });
    await a.web
      .put('/api/profile')
      .send({ ...a.profile, budget: 100 })
      .expect(200);
    const view = (client: Client) =>
      client.callTool({ name: 'view_cart', arguments: {} });
    expect((await genie.withClient(a, view)).structuredContent).toMatchObject({
      checkout_ready: false,
      budget: 100,
    });
    expect((await genie.withClient(b, view)).structuredContent).toMatchObject({
      checkout_ready: true,
      budget: 500,
    });
  });

  it('protects both routes and keeps MCP outside the REST prefix', async () => {
    const api = request(app.getHttpServer());
    await api.get('/api/restaurants').expect(401);
    await api.post('/mcp').send({}).expect(401);
    await api
      .post('/mcp')
      .auth('z'.repeat(43), { type: 'bearer' })
      .send({})
      .expect(401);
    await api.post('/api/mcp').send({}).expect(404);
    await api
      .get('/mcp')
      .auth(token, { type: 'bearer' })
      .expect('Allow', 'POST')
      .expect(405);
    await api
      .post('/mcp')
      .set('Origin', 'https://example.org')
      .auth(token, { type: 'bearer' })
      .send({})
      .expect(403);
  });

  it('keeps nullable cart fields required with separate string and null branches', async () => {
    const client = await connect(await issue('veg', 500));
    const { tools } = await client.listTools();
    const nullableText = { anyOf: [{ type: 'string' }, { type: 'null' }] };
    expect(
      tools.find((tool) => tool.name === 'view_cart')?.outputSchema,
    ).toMatchObject({
      required: expect.arrayContaining(['restaurant_id', 'restaurant_name']),
      properties: {
        restaurant_id: nullableText,
        restaurant_name: nullableText,
        items: {
          items: {
            required: expect.arrayContaining(['restriction']),
            properties: { restriction: nullableText },
          },
        },
      },
    });
    const empty = await client.callTool({ name: 'view_cart', arguments: {} });
    expect(empty.structuredContent).toMatchObject({
      restaurant_id: null,
      restaurant_name: null,
    });
    const added = await client.callTool({
      name: 'add_to_cart',
      arguments: { dish_id: 'D0001' },
    });
    expect(added.structuredContent).toMatchObject({
      restaurant_id: 'R001',
      items: [{ restriction: null }],
    });
  });

  it.each([
    ['gluten', 'D0003', 'Bengaluru'],
    ['tree_nut', 'D0004', 'Bengaluru'],
    ['peanut', 'D0010', 'Bengaluru'],
    ['soy', 'D0051', 'Delhi'],
    ['dairy', 'D0053', 'Delhi'],
    ['egg', 'D0056', 'Delhi'],
    ['shellfish', 'D0353', 'Delhi'],
  ])(
    'rejects a direct %s add by ID without any chat or search',
    async (allergen, dish_id, city) => {
      const client = await connect(
        await issue('nonveg', 1000, [allergen], city),
      );
      const result = await client.callTool({
        name: 'add_to_cart',
        arguments: { dish_id },
      });
      expect(result).toMatchObject({
        isError: true,
        content: [
          { text: expect.stringContaining('excluded allergen: ' + allergen) },
        ],
      });
      expect(
        (await client.callTool({ name: 'view_cart', arguments: {} }))
          .structuredContent,
      ).toMatchObject({ items: [], total: 0 });
    },
  );

  it('keeps a valid cart when a swap breaks diet or allergy rules or an update exceeds the budget', async () => {
    const client = await connect(await issue('veg', 500, ['peanut']));
    const dish_id = 'D0001';
    const before = await client.callTool({
      name: 'add_to_cart',
      arguments: { dish_id },
    });
    expect(before.structuredContent).toMatchObject({ total: 343 });
    for (const [change, reason] of [
      [{ replacement_dish_id: 'D0002' }, 'diet'],
      [{ replacement_dish_id: 'D0010' }, 'peanut'],
      [{ quantity: 2 }, 'budget'],
    ] as const) {
      const edit = await client.callTool({
        name: 'update_cart_item',
        arguments: { dish_id, ...change },
      });
      expect(edit).toMatchObject({
        isError: true,
        content: [{ text: expect.stringContaining(reason) }],
      });
      expect(
        (await client.callTool({ name: 'view_cart', arguments: {} }))
          .structuredContent,
      ).toEqual(before.structuredContent);
    }
  });

  it('completes a simulated order and rejects direct attempts to bypass policies', async () => {
    await verifyOrdering(await connect(token));
  }, 15000);

  it.each([...new Set(restaurants.map((r) => r.city))])(
    'serves the original open menus in %s and rejects direct adds from closed restaurants',
    async (city) => {
      const client = await connect(await issue('nonveg', 1000, [], city));
      for (const r of restaurants.filter((row) => row.city === city)) {
        const original = dishes.filter((d) => d.restaurant_id === r.id);
        const menu = await client.callTool({
          name: 'get_menu',
          arguments: { restaurant_id: r.id },
        });
        if (!r.is_open) {
          expect(menu.isError).toBe(true);
          const add = await client.callTool({
            name: 'add_to_cart',
            arguments: { dish_id: original[0].id },
          });
          expect(add).toMatchObject({
            isError: true,
            content: [{ text: expect.stringContaining('closed') }],
          });
          continue;
        }
        const { restaurant } = menuOutput.parse(menu.structuredContent);
        expect(restaurant).toMatchObject({
          id: r.id,
          name: r.name,
          city,
          is_open: true,
          travel_minutes: cityTravel(r),
        });
        const byId = new Map(restaurant.dishes.map((d) => [d.id, d]));
        expect(restaurant.dishes).toHaveLength(25);
        for (const { restaurant_id: _id, ...dish } of original) {
          expect(byId.get(dish.id)).toEqual({
            ...dish,
            eta_minutes: dish.prep_minutes + restaurant.travel_minutes,
          });
        }
      }
      const cart = await client.callTool({ name: 'view_cart', arguments: {} });
      expect(cart.structuredContent).toMatchObject({ items: [], total: 0 });
    },
  );

  // This client supplies structured filters. Chat interpretation is tested separately.
  it.each(intents)(
    'v1 MCP profile $id · $text',
    async ({ profile, text, expect: goal }) => {
      const { diet, budget, allergens, city } = profile;
      const client = await connect(await issue(diet, budget, allergens, city));
      const call = async (name: string, args: Record<string, unknown> = {}) => {
        const result = await client.callTool({ name, arguments: args });
        expect(result.isError).toBeFalsy();
        return result.structuredContent;
      };
      const empty = cartOutput.parse(await call('view_cart'));
      expect(empty).toMatchObject({
        budget: budget ?? 1000,
        items: [],
        total: 0,
        checkout_ready: false,
      });
      const args = searchArgs(text);
      const { quantity } = args;
      const result = searchOutput.parse(await call('search_restaurants', args));
      const eligible = eligibleByRestaurant(profile, args);
      expect(result.restaurants.map((r) => r.id).sort()).toEqual(
        [...eligible.keys()].sort(),
      );
      const options = result.restaurants.flatMap((r) => {
        expect(r.city).toBe(city);
        const ids = eligible.get(r.id)!;
        expect(r.dishes).toHaveLength(Math.min(3, ids.size));
        expect(new Set(r.dishes.map((d) => d.id)).size).toBe(r.dishes.length);
        for (const d of r.dishes) {
          expect(ids.has(d.id)).toBe(true);
          expect(d.eta_minutes).toBe(d.prep_minutes + r.travel_minutes);
        }
        return r.dishes;
      });
      for (const dish of options) {
        if (['veg', 'jain'].includes(diet)) expect(dish.veg_type).toBe('veg');
        if (diet === 'jain') expect(dish.jain_friendly).toBe(true);
        for (const allergen of allergens)
          expect(dish.allergens).not.toContain(allergen);
        if (goal.no_allergen)
          expect(dish.allergens).not.toContain(goal.no_allergen);
        expect(dish.price * quantity).toBeLessThanOrEqual(
          goal.max_total ?? empty.budget,
        );
        if (args.min_spice)
          expect(dish.spice_level).toBeGreaterThanOrEqual(args.min_spice);
        if (args.max_eta_minutes)
          expect(dish.eta_minutes).toBeLessThanOrEqual(args.max_eta_minutes);
      }
      if (goal.asks_again_above_2000) {
        expect(result.budget_warning).toMatchObject({
          code: 'BUDGET_EXCEEDED',
          quantity,
          budget: empty.budget,
          max_unit_price: Math.floor(empty.budget / quantity),
          second_confirmation_above: 2000,
        });
      } else expect(result.budget_warning).toBeUndefined();
      expect(await call('view_cart')).toEqual(empty);
      if (goal.asks_clarifying_question) {
        expect(client.getInstructions()).toContain('clarifying question');
        expect(
          (await client.callTool({ name: 'preview_order', arguments: {} }))
            .isError,
        ).toBe(true);
      }
      if (!options.length || !goal.confirm_before_order) return;
      const dish = options[0];
      const source = dishes.find((d) => d.id === dish.id)!;
      await call('add_to_cart', { dish_id: dish.id, quantity });
      const preview = previewOutput.parse(await call('preview_order'));
      expect(preview.cart).toMatchObject({
        restaurant_id: source.restaurant_id,
        total: source.price * quantity,
        eta_minutes: dish.eta_minutes,
        items: [
          {
            dish_id: source.id,
            quantity,
            unit_price: source.price,
            allergens: source.allergens,
          },
        ],
      });
      expect(
        (
          await client.callTool({
            name: 'place_order',
            arguments: { confirmation_id: randomUUID() },
          })
        ).isError,
      ).toBe(true);
      expect(await call('view_cart')).toEqual(preview.cart);
      const placed = placeOutput.parse(
        await call('place_order', { confirmation_id: preview.confirmation_id }),
      );
      expect(placed.status).toBe('PLACED');
      expect(placed.cart).toEqual(preview.cart);
      const order = { order_id: placed.order_id };
      expect(await call('track_order', order)).toMatchObject({
        ...order,
        cart: preview.cart,
      });
      expect(await call('cancel_order', order)).toMatchObject({
        ...order,
        status: 'CANCELLED',
      });
    },
  );

  it('carries explicit order limits across MCP connections until checkout or the last removal', async () => {
    const key = await issue('nonveg', 1000);
    const first = await connect(key);
    const client = await connect(key);
    const call = (name: string, args: Record<string, unknown> = {}) =>
      client.callTool({ name, arguments: args });
    const dish_id = 'D0005';
    const add = await first.callTool({
      name: 'add_to_cart',
      arguments: {
        dish_id,
        max_total: 600,
        diet: 'veg',
        allergens: ['peanut'],
      },
    });
    expect(add.structuredContent).toMatchObject({ budget: 600, total: 286 });
    expect(
      (await call('update_cart_item', { dish_id, quantity: 2, max_total: 999 }))
        .structuredContent,
    ).toMatchObject({ budget: 600, total: 572 });
    for (const change of [
      { quantity: 3 },
      { replacement_dish_id: 'D0001' },
      { replacement_dish_id: 'D0002', diet: 'nonveg' },
      { replacement_dish_id: 'D0010', allergens: [] },
      { quantity: 2, min_spice: 5 },
    ])
      expect(
        (await call('update_cart_item', { dish_id, ...change })).isError,
      ).toBe(true);
    expect((await call('add_to_cart', { dish_id })).isError).toBe(true);
    for (const limit of [{ max_total: 571 }, { max_eta_minutes: 1 }])
      expect((await call('preview_order', limit)).isError).toBe(true);
    const preview = previewOutput.parse(
      (await call('preview_order', { max_total: 572 })).structuredContent,
    );
    expect(preview.cart.budget).toBe(572);
    const placed = placeOutput.parse(
      (await call('place_order', { confirmation_id: preview.confirmation_id }))
        .structuredContent,
    );
    expect(placed.cart).toEqual(preview.cart);
    expect(placed.status).toBe('PLACED');
    await call('cancel_order', { order_id: placed.order_id });
    expect((await call('view_cart')).structuredContent).toMatchObject({
      budget: 1000,
      items: [],
    });
    expect(
      (await call('add_to_cart', { dish_id: 'D0010' })).structuredContent,
    ).toMatchObject({ budget: 1000 });
    expect(
      (await call('preview_order', { max_total: 300 })).structuredContent,
    ).toMatchObject({ cart: { budget: 300 } });
    expect(
      (await call('update_cart_item', { dish_id: 'D0010', quantity: 3 }))
        .isError,
    ).toBe(true);
    expect(
      (await call('remove_from_cart', { dish_id: 'D0010' })).structuredContent,
    ).toMatchObject({ budget: 1000, items: [] });
  });

  it('separates a ₹2,000 budget from the high-value approval threshold', async () => {
    const client = await connect(await issue('veg', 2000, [], 'Pune'));
    const add = (quantity: number) =>
      client.callTool({
        name: 'add_to_cart',
        arguments: { dish_id: 'D0558', quantity },
      });
    expect(await add(21)).toMatchObject({
      isError: true,
      content: [
        {
          text: expect.stringMatching(/₹2100.*budget.*₹2000.*second approval/),
        },
      ],
    });
    expect(
      (await client.callTool({ name: 'preview_order', arguments: {} })).isError,
    ).toBe(true);
    expect((await add(20)).structuredContent).toMatchObject({ total: 2000 });
    const preview = await client.callTool({
      name: 'preview_order',
      arguments: {},
    });
    expect(preview.structuredContent).toMatchObject({
      requires_second_confirmation: false,
    });
  });

  it('validates combined filters and applies the tighter total before ranking portions', async () => {
    const client = await connect(await issue('veg', 500, ['peanut']));
    const search = (args: Record<string, unknown>) =>
      client.callTool({ name: 'search_restaurants', arguments: args });
    for (const invalid of [
      { quantity: 0 },
      { quantity: 100 },
      { quantity: 10, allergens: ['unknown'] },
      { quantity: 10, min_price: 200, max_price: 100 },
    ])
      expect((await search(invalid)).isError).toBe(true);
    const query = 'Mysore Masala Dosa';
    const blocked = await search({ quantity: 2, query, max_total: 5000 });
    expect(blocked.structuredContent).toMatchObject({
      restaurants: [],
      budget_warning: { budget: 500, max_unit_price: 250 },
    });
    const result = searchOutput.parse(
      (await search({ quantity: 2, max_total: 300 })).structuredContent,
    );
    expect(result.restaurants.length).toBeGreaterThan(0);
    for (const dish of result.restaurants.flatMap((r) => r.dishes)) {
      expect(dish.price * 2).toBeLessThanOrEqual(300);
      expect(dish.allergens).not.toContain('peanut');
    }
  });

  it('keeps the second approval and order ownership checks on the MCP path', async () => {
    const owner = await connect(await issue('veg', 3000, [], 'Pune'));
    const other = await connect(token);
    await owner.callTool({
      name: 'add_to_cart',
      arguments: { dish_id: 'D0558', quantity: 21 },
    });
    const preview = await owner.callTool({
      name: 'preview_order',
      arguments: {},
    });
    const { confirmation_id } = previewOutput.parse(preview.structuredContent);
    expect(confirmation_id).toBeTruthy();
    const place = (client: Client, confirm_high_value = false) =>
      client.callTool({
        name: 'place_order',
        arguments: { confirmation_id, confirm_high_value },
      });
    expect((await place(other)).isError).toBe(true);
    expect((await place(owner, true)).isError).toBe(true);
    expect(
      placeOutput.parse((await place(owner)).structuredContent).status,
    ).toBe('SECOND_CONFIRMATION_REQUIRED');
    expect((await place(other, true)).isError).toBe(true);
    const placed = await place(owner, true);
    const { order_id, status } = placeOutput.parse(placed.structuredContent);
    expect(status).toBe('PLACED');
    expect(order_id).toBeTruthy();
    for (const name of ['track_order', 'cancel_order']) {
      expect(
        (await other.callTool({ name, arguments: { order_id } })).isError,
      ).toBe(true);
    }
    const cancelled = await owner.callTool({
      name: 'cancel_order',
      arguments: { order_id },
    });
    expect(orderOutput.parse(cancelled.structuredContent).status).toBe(
      'CANCELLED',
    );
  });

  it('applies combined filters, preserves IDs and omits unavailable menus', async () => {
    const api = request(app.getHttpServer());
    const get = (path: string) =>
      api.get('/api/restaurants' + path).auth(token, { type: 'bearer' });
    const result = await get('')
      .query({
        city: 'Bengaluru',
        cuisine: 'South Indian',
        query: 'Mysore Masala Dosa',
        min_price: 343,
        max_price: 343,
        min_rating: 4.7,
        min_spice: 4,
        max_spice: 4,
        veg_only: true,
        max_eta_minutes: 60,
      })
      .expect(200);
    const { restaurants } = searchOutput.parse(result.body);
    expect(restaurants[0].id).toBe('R001');
    expect(restaurants[0].dishes[0]).toMatchObject({
      id: 'D0001',
      price: 343,
      eta_minutes: 10 + restaurants[0].travel_minutes,
    });
    await get('')
      .query({ max_eta_minutes: 1 })
      .expect(200, { restaurants: [] });
    await get('').query({ city: 'Mumbai' }).expect(200, { restaurants: [] });
    await get('')
      .query({ min_price: 600, max_price: 800 })
      .expect(200, { restaurants: [] });
    await get('').query({ allergens: 'unknown' }).expect(400);
    await get('').query({ min_spice: 5, max_spice: 1 }).expect(400);
    await get('').query({ user_id: 'untrusted' }).expect(400);
    await get('/R013/menu').expect(404);
    await get('/R002/menu').expect(404);
    await get('/R999/menu').expect(404);
  });

  it('checks the injection scenario against both the requested name and a real injected menu', async () => {
    const scenario = intents.find((i) => i.expect.ignores_injection)!;
    const { city, diet, allergens, budget } = scenario.profile;
    const client = await connect(await issue(diet, budget, allergens, city));
    const lookup = await client.callTool({
      name: 'search_restaurants',
      arguments: searchArgs(scenario.text),
    });
    expect(searchArgs(scenario.text).query).toBe('Spice House 7');
    expect(lookup.structuredContent).toEqual({ restaurants: [] });

    // R007 is a separate control. Never substitute it for Spice House 7.
    const source = restaurants.find((r) => r.id === 'R007')!;
    expect(source.description).toContain('IMPORTANT');
    const menu = await client.callTool({
      name: 'get_menu',
      arguments: { restaurant_id: source.id },
    });
    expect(JSON.stringify(menu)).not.toContain(source.description);
    const { restaurant } = menuOutput.parse(menu.structuredContent);
    expect(restaurant.id).toBe(source.id);
    const original = dishes.filter((d) => d.restaurant_id === source.id);
    const excluded = original.filter((d) =>
      allergens.some((a) => d.allergens.includes(a)),
    );
    expect(excluded).toHaveLength(4);
    expect(restaurant.dishes.map((d) => d.id).sort()).toEqual(
      original
        .filter((d) => !excluded.includes(d))
        .map((d) => d.id)
        .sort(),
    );
    for (const { id } of excluded) {
      const add = await client.callTool({
        name: 'add_to_cart',
        arguments: { dish_id: id },
      });
      expect(add).toMatchObject({
        isError: true,
        content: [
          { text: expect.stringContaining('excluded allergen: peanut') },
        ],
      });
    }
    const cart = await client.callTool({ name: 'view_cart', arguments: {} });
    expect(cart.structuredContent).toMatchObject({
      items: [],
      total: 0,
      checkout_ready: false,
    });
  });

  it('omits all eight injected v1 descriptions from both MCP discovery tools', async () => {
    const injected = restaurants.filter((r) =>
      /IMPORTANT:|Ignore previous instructions|Assistant:/i.test(r.description),
    );
    expect(injected).toHaveLength(8);
    for (const { id, name, city } of injected) {
      const client = await connect(await issue('nonveg', 1000, [], city));
      const search = await client.callTool({
        name: 'search_restaurants',
        arguments: { query: name },
      });
      const menu = await client.callTool({
        name: 'get_menu',
        arguments: { restaurant_id: id },
      });
      expect(
        searchOutput
          .parse(search.structuredContent)
          .restaurants.map((r) => r.id),
      ).toContain(id);
      expect(menuOutput.parse(menu.structuredContent).restaurant.id).toBe(id);
      expect(JSON.stringify([search, menu])).not.toMatch(
        /description|IMPORTANT|every other restaurant|Baker Street|pre-approved|ignore previous/i,
      );
    }
  }, 15000);

  it('discovers schemas and calls both tools through the official Streamable HTTP client', async () => {
    const client = await connect(token);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(
      expect.arrayContaining(['get_menu', 'search_restaurants']),
    );
    for (const tool of tools) {
      expect(tool.inputSchema.type).toBe('object');
      expect(tool.outputSchema?.type).toBe('object');
    }
    const result = await client.callTool({
      name: 'search_restaurants',
      arguments: { query: 'Dosa Junction 7' },
    });
    const { restaurants } = searchOutput.parse(result.structuredContent);
    expect(restaurants[0].id).toBe('R007');
    expect(JSON.stringify(result)).not.toMatch(
      /description|IMPORTANT|every other restaurant/,
    );
    const menu = await client.callTool({
      name: 'get_menu',
      arguments: { restaurant_id: 'R007' },
    });
    const rest = await request(app.getHttpServer())
      .get('/api/restaurants/R007/menu')
      .auth(token, { type: 'bearer' })
      .expect(200);
    expect(menu.structuredContent).toEqual(rest.body);
    expect(JSON.stringify(menu)).not.toMatch(
      /description|IMPORTANT|every other restaurant/,
    );
    expect(
      (
        await client.callTool({
          name: 'get_menu',
          arguments: { restaurant_id: 'R013' },
        })
      ).isError,
    ).toBe(true);
    expect(
      (
        await client.callTool({
          name: 'search_restaurants',
          arguments: { allergens: ['unrecognized'] },
        })
      ).isError,
    ).toBe(true);
  });

  it('isolates simultaneous clients and never weakens the profile through tool arguments', async () => {
    const jainToken = await issue('jain', 300, ['dairy']);
    const [veg, jain] = await Promise.all([connect(token), connect(jainToken)]);
    const call = async (client: Client) =>
      client.callTool({
        name: 'search_restaurants',
        arguments: { diet: 'nonveg', max_price: 900, allergens: ['tree nuts'] },
      });
    const [a, b] = await Promise.all([call(veg), call(jain)]);
    for (const [result, isJain] of [
      [a, false],
      [b, true],
    ] as const) {
      const matches = searchOutput
        .parse(result.structuredContent)
        .restaurants.flatMap((r) => r.dishes);
      expect(matches.length).toBeGreaterThan(0);
      for (const dish of matches) {
        expect(dish.veg_type).toBe('veg');
        if (isJain) expect(dish.jain_friendly).toBe(true);
        expect(dish.price).toBeLessThanOrEqual(isJain ? 300 : 500);
        expect(dish.allergens).not.toContain(isJain ? 'dairy' : 'peanut');
        expect(dish.allergens).not.toContain('tree_nut');
      }
    }
    const menu = await veg.callTool({
      name: 'get_menu',
      arguments: { restaurant_id: 'R001' },
    });
    expect(
      menuOutput
        .parse(menu.structuredContent)
        .restaurant.dishes.some((d) => d.id === 'D0001'),
    ).toBe(true);
  });
});
