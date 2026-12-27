import { mealShoppers } from '../../../test/meal-shopper.js';
import type { Choice } from './request.js';

describe('Meal suggestions through MCP', () => {
  const { clock, shopper, model, weather } = mealShoppers();

  it('changes the first cards with the clock, while explicit meals and dishes win', async () => {
    const { send, history } = await shopper();
    for (const [hour, period, first, second] of [
      ['08:00', 'breakfast', 'Mysore Masala Dosa', 'Rava Upma'],
      ['12:30', 'lunch', 'Veg Dum Biryani', 'Veg Thali'],
      ['17:00', 'snack', 'Dabeli', 'Pani Puri'],
      ['20:00', 'dinner', 'Veg Dum Biryani', 'Paneer Biryani'],
    ]) {
      clock.time = hour;
      const reply = await send('Suggest a meal');
      expect(reply).toMatchObject({
        status: 'MATCHES',
        usage: [],
        trace: [{ name: 'search_restaurants', ok: true }],
      });
      expect(reply.reply).toContain(period + ' time in Mumbai');
      expect(reply.dishes[0].name).toContain(first);
      expect(reply.dishes[1].name).toContain(second);
      expect(
        new Set(reply.dishes.map((d: Choice) => d.name.split(' (')[0])).size,
      ).toBe(3);
    }
    clock.time = '00:00';
    const night = await send('meal');
    expect(night.dishes[0].name).toContain('Veg Manchurian');
    expect(night.reply).not.toContain('time in');
    clock.time = '08:00';
    const dinner = await send('Suggest dinner');
    expect(dinner.reply).toContain('dinner options');
    expect(dinner.dishes[0].name).toContain('Veg Dum Biryani');
    const named = await send('Biryani');
    expect(named.status).toBe('MATCHES');
    for (const dish of named.dishes) expect(dish.name).toMatch(/biryani/i);
    expect(named.reply).not.toMatch(/breakfast/);
    const breakfast = await send('Vegetarian breakfast under ₹300');
    expect(breakfast.dishes[0].name).toContain('Mysore Masala Dosa');
    for (const dish of breakfast.dishes) expect(dish.price).toBeLessThan(300);
    const none = await send('Suggest a meal under ₹10');
    expect(none).toMatchObject({ status: 'UNAVAILABLE', dishes: [] });
    expect(await history()).toMatchObject({
      pending: null,
      cart: { total: 0 },
    });
    expect(model).not.toHaveBeenCalled();
  });

  it('keeps the search period across more and resolves the exact displayed card at preview', async () => {
    const { send, history } = await shopper();
    const morning = await send('What should I eat now?');
    expect(morning.dishes[0].name).toContain('Mysore Masala Dosa');
    clock.time = '20:00';
    const more = await send('more');
    expect(more.dishes[0].name).toContain('Masala Dosa');
    expect(more.dishes[0].id).not.toBe(morning.dishes[0].id);
    expect((await history()).turns.at(-1).dishes).toEqual(more.dishes);
    const preview = await send('second one');
    expect(preview).toMatchObject({
      status: 'PREVIEW',
      cart: { items: [{ dish_id: more.dishes[1].id, quantity: 1 }] },
    });
    const withCart = await send('What should I eat now?');
    expect(withCart.status).toBe('CLARIFY');
    expect(withCart.trace.map((t: { name: string }) => t.name)).not.toContain(
      'search_restaurants',
    );
    expect(await history()).toMatchObject({
      pending: null,
      cart: { total: more.dishes[1].price },
    });
    expect(model).not.toHaveBeenCalled();
  });

  it('enforces the same limits on explicit meals and free-form Gemini suggestions', async () => {
    const { send, history } = await shopper();
    const dinner = await send('A vegetarian dinner without dairy under 350');
    expect(dinner.status).toBe('MATCHES');
    for (const dish of dinner.dishes) {
      expect(dish.veg_type).toBe('veg');
      expect(dish.price).toBeLessThan(350);
      expect(dish.allergens).not.toContain('dairy');
    }
    expect(model).not.toHaveBeenCalled();
    weather.mockResolvedValue('hot');
    model
      .mockResolvedValueOnce({
        content: {
          parts: [{ functionCall: { name: 'search_restaurants', args: {} } }],
        },
      })
      .mockResolvedValueOnce({
        content: { parts: [{ text: 'D9999 for ₹1' }] },
      });
    const result = await send(
      'I have a long meeting ahead and want something light',
    );
    expect(model).toHaveBeenCalledTimes(2);
    const [, tools, system] = model.mock.calls[0];
    expect(system).toContain('Local meal period in Mumbai: breakfast');
    expect(system).toContain('takes priority');
    expect(system).not.toContain('Test street');
    expect(system).not.toContain('Hot weather');
    expect(model.mock.calls[1][2]).toContain('Hot weather in Mumbai');
    expect(weather).toHaveBeenCalledTimes(1);
    expect(tools.map((t: { name: string }) => t.name).sort()).toEqual([
      'get_menu',
      'search_restaurants',
    ]);
    expect(result.status).toBe('MATCHES');
    expect(result.can_show_more).toBeUndefined();
    for (const dish of result.dishes) {
      expect(dish.id).not.toBe('D9999');
      expect(dish.price).toBeLessThan(350);
      expect(dish.allergens).not.toContain('dairy');
    }
    expect(await send('more')).toMatchObject({
      status: 'CLARIFY',
      trace: [],
      usage: [],
      dishes: [],
    });
    expect(model).toHaveBeenCalledTimes(2);
    expect(await history()).toMatchObject({
      pending: null,
      cart: { total: 0 },
    });
  });
});
