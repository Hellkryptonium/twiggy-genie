import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { profiles } from '@twiggy/database';
import { inArray } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../../app.module.js';
import { configureApp } from '../../configure-app.js';
import { Database } from '../../database/database.service.js';
import { menuOutput, searchOutput } from '../catalogue/contracts.js';
import {
  previewOutput,
  placeOutput,
  orderOutput,
} from '../ordering/contracts.js';
import { verifyOrdering } from '../../../scripts/verify-mcp.js';

describe('Authenticated discovery', () => {
  let app: INestApplication<App>;
  let url: URL;
  let token: string;
  const hashes: string[] = [];
  const clients: Client[] = [];
  async function issue(
    diet: string,
    budget: number,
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
        .db.delete(profiles)
        .where(inArray(profiles.tokenHash, hashes));
    } finally {
      await app.close();
    }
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

  it('completes a simulated order and rejects direct attempts to bypass policies', async () => {
    await verifyOrdering(await connect(token));
  }, 15000);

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
