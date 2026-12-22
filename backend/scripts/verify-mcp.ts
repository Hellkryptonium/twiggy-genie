import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { z } from 'zod';

function checkSchemaTypes(schema: unknown, path: string) {
  if (!schema || typeof schema !== 'object') return;
  for (const [key, value] of Object.entries(schema)) {
    if (key === 'type' && Array.isArray(value)) {
      assert.fail(`${path}.type must use separate anyOf branches`);
    }
    checkSchemaTypes(value, `${path}.${key}`);
  }
}

export async function verifyOrdering(client: Client) {
  const { tools } = await client.listTools();
  for (const tool of tools) {
    checkSchemaTypes(tool.inputSchema, `${tool.name}.inputSchema`);
    checkSchemaTypes(tool.outputSchema, `${tool.name}.outputSchema`);
  }
  for (const name of [
    'search_restaurants',
    'get_menu',
    'add_to_cart',
    'view_cart',
    'preview_order',
    'place_order',
    'track_order',
    'cancel_order',
    'update_cart_item',
    'remove_from_cart',
  ]) {
    const tool = tools.find((t) => t.name === name);
    assert.equal(tool?.inputSchema.type, 'object', name);
    assert.equal(tool?.outputSchema?.type, 'object', name);
  }
  async function call(
    name: string,
    args: Record<string, unknown> = {},
    expectError = false,
  ) {
    const result = await client.callTool({ name, arguments: args });
    assert.equal(Boolean(result.isError), expectError, name);
    if (expectError) return;
    return z.record(z.string(), z.unknown()).parse(result.structuredContent);
  }
  const search = await call('search_restaurants', {
    query: 'Mysore Masala Dosa',
  });
  assert.ok(JSON.stringify(search).includes('R001'));
  const menu = await call('get_menu', { restaurant_id: 'R001' });
  assert.ok(JSON.stringify(menu).includes('D0001'));
  // Direct tool calls must enforce the same constraints as guided discovery.
  for (const dish_id of ['D0002', 'D0010', 'D0301'])
    await call('add_to_cart', { dish_id }, true);
  await call('place_order', {}, true);
  await call('add_to_cart', { dish_id: 'D0001' });
  await call('add_to_cart', { dish_id: 'D0001' }, true);
  assert.equal((await call('view_cart'))?.total, 343);
  const stale = await call('preview_order');
  await call('update_cart_item', {
    dish_id: 'D0001',
    replacement_dish_id: 'D0005',
  });
  await call('place_order', { confirmation_id: stale?.confirmation_id }, true);
  await call('remove_from_cart', { dish_id: 'D0005' });
  await call('add_to_cart', { dish_id: 'D0001' });
  const preview = await call('preview_order');
  const confirmation_id = z.uuid().parse(preview?.confirmation_id);
  const placed = await call('place_order', { confirmation_id });
  assert.equal(placed?.status, 'PLACED');
  const order_id = z.uuid().parse(placed?.order_id);
  await call('place_order', { confirmation_id }, true);
  assert.equal((await call('view_cart'))?.total, 0);
  assert.equal((await call('track_order', { order_id }))?.can_cancel, true);
  assert.equal((await call('cancel_order', { order_id }))?.status, 'CANCELLED');
  assert.equal((await call('track_order', { order_id }))?.status, 'CANCELLED');
}

if (import.meta.main) {
  const url = URL.parse(process.argv[2] ?? '');
  if (
    !url ||
    url.href !== url.origin + '/' ||
    !(
      url.protocol === 'https:' ||
      (url.protocol === 'http:' &&
        ['localhost', '127.0.0.1'].includes(url.hostname))
    )
  ) {
    throw new Error('Supply a Twiggy HTTPS origin or a local HTTP origin');
  }
  const response = await fetch(new URL('/api/eval/token', url), {
    method: 'POST',
    redirect: 'error',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      diet: 'veg',
      allergens: ['peanut'],
      city: 'Bengaluru',
      budget: 500,
    }),
  });
  assert.equal(response.status, 200, 'Evaluation token request failed');
  const { token } = z
    .object({ token: z.string().min(1) })
    .parse(await response.json());
  const client = new Client({ name: 'twiggy-order-check', version: '1.0.0' });
  try {
    await client.connect(
      new StreamableHTTPClientTransport(new URL('/mcp', url), {
        requestInit: { headers: { Authorization: 'Bearer ' + token } },
      }),
    );
    await verifyOrdering(client);
    console.log(
      'MCP passed: eight required tools and both cart edits. Simulated order cancelled.',
    );
  } finally {
    await client.close();
  }
}
