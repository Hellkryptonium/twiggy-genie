import { mealShoppers } from '../../../test/meal-shopper.js';

describe('Revising a request', () => {
  const { shopper, model } = mealShoppers();
  it('retains a rejected dish and an allergy across pages without a cart edit', async () => {
    const { send, history } = await shopper();
    await send('Find a dosa without peanuts');
    await send('Show more');
    for (const text of [
      'Find me something other than dosa',
      'Show more',
      "I don't want those I would like anything other than dosa",
    ]) {
      const result = await send(text);
      expect(result.status).toBe('MATCHES');
      for (const d of result.dishes) {
        expect(d.name).not.toMatch(/dosa/i);
        expect(d.allergens).not.toContain('peanut');
      }
    }
    const again = await send('Find a dosa');
    expect(again.status).toBe('MATCHES');
    for (const d of again.dishes) {
      expect(d.name).toMatch(/dosa/i);
      expect(d.allergens).not.toContain('peanut');
    }
    expect((await history()).cart.items).toEqual([]);
    expect(model).not.toHaveBeenCalled();
  });

  it('lets Gemini reject a list without giving it permission to edit the cart', async () => {
    const { send, history } = await shopper();
    await send('Find a dosa');
    model.mockResolvedValueOnce({
      content: { role: 'model', parts: [{ text: 'DIFFERENT' }] },
    });
    const result = await send(
      'These are not doing it for me, surprise me with a different direction',
    );
    expect(result.status).toBe('MATCHES');
    expect(
      new Set(
        result.dishes.map((d: { restaurant_id: string }) => d.restaurant_id),
      ).size,
    ).toBeGreaterThan(1);
    expect(
      result.dishes.every((d: { name: string }) => !/dosa/i.test(d.name)),
    ).toBe(true);
    expect((await history()).cart.items).toEqual([]);
    expect(model).toHaveBeenCalledTimes(1);
  });

  it('checks quantity corrections and treats yes after a replacement question as browsing only', async () => {
    const { send, history } = await shopper();
    const page = await send('Find a dosa under ₹400');
    const dish = page.dishes.find((d: { price: number }) => d.price > 200);
    const preview = await send('Add ' + dish.id);
    expect(preview.status).toBe('PREVIEW');
    expect((await send('Haan')).status).toBe('CLARIFY');
    expect(
      (await send('fir ek hi kardo')).trace.map(
        (t: { name: string }) => t.name,
      ),
    ).toEqual(['view_cart', 'preview_order']);
    await send('Find a dosa');
    expect((await send('Add ' + dish.id)).reply).toMatch(/replace/i);
    const reply = await send('yes');
    expect(reply.status).toBe('CLARIFY');
    expect((await send('yes')).reply).toMatch(/which replacement/i);
    expect(
      reply.trace.some(
        (t: { name: string }) =>
          t.name === 'place_order' || t.name === 'update_cart_item',
      ),
    ).toBe(false);
    expect(await history()).toMatchObject({
      pending: null,
      cart: { items: [{ dish_id: dish.id, quantity: 1 }] },
    });
    expect(model).not.toHaveBeenCalled();
  });
});
