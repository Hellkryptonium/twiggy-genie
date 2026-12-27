import { mealShoppers } from '../../../test/meal-shopper.js';

describe('Browsing after a comparison', () => {
  const { shopper, model } = mealShoppers();

  it('keeps the dosa search through a Gemini comparison and numbers the next page afresh', async () => {
    const { send, history } = await shopper();
    const first = await send('Find a dosa without peanuts under ₹600');
    expect(first.can_show_more).toBe(true);
    model.mockResolvedValueOnce({
      content: { role: 'model', parts: [{ text: 'COMPARE' }] },
    });
    const comparison = await send('Which of those is better value?');
    const saved = await history();
    const next = await send('Show more');
    expect(next).toMatchObject({
      status: 'MATCHES',
      trace: [{ name: 'search_restaurants', ok: true }],
      usage: [],
    });
    expect(next.dishes.length).toBeGreaterThanOrEqual(2);
    expect(comparison).toMatchObject({
      status: 'CLARIFY',
      trace: [],
      dishes: [],
      can_show_more: true,
    });
    expect(saved.turns.at(-1).can_show_more).toBe(true);
    const seen = new Set(first.dishes.map((d: { id: string }) => d.id));
    for (const dish of next.dishes) {
      expect(dish.name).toMatch(/dosa/i);
      expect(seen.has(dish.id)).toBe(false);
      expect(dish.price).toBeLessThan(600);
      expect(dish.allergens).not.toContain('peanut');
    }
    expect(await history()).toMatchObject({
      constraints: { excluded: ['peanut'], max: 599 },
      pending: null,
      cart: { total: 0 },
    });
    expect(await send('Second one')).toMatchObject({
      status: 'PREVIEW',
      cart: { items: [{ dish_id: next.dishes[1].id, quantity: 1 }] },
    });
    expect(model).toHaveBeenCalledTimes(1);
  });

  it('drops the old search when Gemini starts a different request', async () => {
    const { send } = await shopper();
    await send('Find a dosa');
    expect((await send('Which one is cheapest?')).can_show_more).toBe(true);
    model.mockResolvedValueOnce({
      content: {
        role: 'model',
        parts: [{ text: 'Would you prefer a snack or a meal?' }],
      },
    });
    const other = await send('Something crunchy instead');
    expect(other.can_show_more).toBeFalsy();
    expect((await send('Show more')).status).toBe('CLARIFY');
    expect(model).toHaveBeenCalledTimes(1);
  });
});
