import { mealShoppers } from '../../../test/meal-shopper.js';

describe('Browsing more recommendations through MCP', () => {
  const { shopper, model } = mealShoppers();

  it('shows new meal names before versions, even on the third page', async () => {
    const { send } = await shopper();
    const names = new Set<string>();
    for (const message of ['meal', 'more', 'Show more']) {
      const result = await send(message);
      expect(result.status).toBe('MATCHES');
      for (const dish of result.dishes) {
        const name = dish.name.split(' (')[0];
        expect(names.has(name)).toBe(false);
        names.add(name);
      }
    }
    expect(model).not.toHaveBeenCalled();
  });

  it('keeps two portions when browsing alternatives and selecting a later card', async () => {
    const { send, history } = await shopper();
    expect(await send('chicken biryani for two')).toMatchObject({
      status: 'UNAVAILABLE',
      can_browse: true,
    });
    const first = await send('Show alternatives');
    expect(first.can_show_more).toBe(true);
    const next = await send('more');
    expect(next.status).toBe('MATCHES');
    for (const dish of next.dishes) {
      expect(dish.quantity).toBe(2);
      expect(dish.price * 2).toBeLessThanOrEqual(600);
      expect(dish.veg_type).toBe('veg');
    }
    expect(await history()).toMatchObject({
      pending: null,
      cart: { total: 0 },
    });
    expect(await send('first one')).toMatchObject({
      status: 'PREVIEW',
      cart: { items: [{ dish_id: next.dishes[0].id, quantity: 2 }] },
    });
    expect(model).not.toHaveBeenCalled();
  });

  it('keeps a named dish until the shopper explicitly asks for alternatives', async () => {
    const { send, history } = await shopper();
    const ids = new Set<string>();
    for (const message of ['Find a dosa', 'more']) {
      const result = await send(message);
      expect(result.status).toBe('MATCHES');
      for (const dish of result.dishes) {
        expect(dish.name).toMatch(/dosa/i);
        ids.add(dish.id);
      }
      const comparison = await send('Help me choose');
      expect(comparison.can_show_more).toBe(result.can_show_more);
    }
    // MCP also matches restaurant names. Only five of the returned dishes are dosas.
    expect(ids.size).toBe(5);
    expect(await send('more')).toMatchObject({
      status: 'UNAVAILABLE',
      can_browse: true,
      dishes: [],
    });
    expect(await send('Show alternatives')).toMatchObject({
      status: 'MATCHES',
      trace: [{ name: 'search_restaurants', ok: true }],
    });
    expect(await history()).toMatchObject({
      pending: null,
      cart: { total: 0 },
    });
    expect(model).not.toHaveBeenCalled();
  });
});
