import { mealShoppers } from '../../../test/meal-shopper.js';

describe('Revising a chat budget', () => {
  const { shopper, model } = mealShoppers();
  const profile = { city: 'Bengaluru', diet: 'veg' };

  it('uses a corrected total on both pages, selection and checkout', async () => {
    const { send, history } = await shopper(profile);
    await send('Find a dosa without peanuts under ₹350');
    const cheaper = await send('Actually my budget is now ₹180 including fees');
    expect(cheaper.limits.max).toBe(180);
    expect(cheaper.reply).toContain('₹180');
    const restored = await history();
    expect(restored.constraints).toMatchObject({
      max: 180,
      excluded: ['peanut'],
    });
    expect(restored.cart.total).toBe(0);
    const more = await send('Show more');
    for (const page of [cheaper, more]) {
      expect(page.status).toBe('MATCHES');
      expect(page.dishes.length).toBeGreaterThan(0);
      for (const dish of page.dishes) {
        expect(dish.price).toBeLessThanOrEqual(180);
        expect(dish.allergens).not.toContain('peanut');
      }
    }
    const preview = await send('First one');
    expect(preview.status).toBe('PREVIEW');
    expect(preview.cart.total).toBe(more.dishes[0].price);
    expect((await send('Make it three')).status).toBe('BLOCKED');
    expect((await send('yes', preview.reply_id)).status).toBe('STALE');
    const fresh = await send('checkout');
    expect(fresh.cart.total).toBeLessThanOrEqual(180);
    expect((await send('yes', fresh.reply_id)).status).toBe('PLACED');
    expect(model).not.toHaveBeenCalled();
  });

  it('retires a pending approval and blocks review for a cart over the new limit', async () => {
    const { send, history } = await shopper(profile);
    await send('Find a dosa under ₹350');
    const old = await send('Second one');
    expect(old.cart.total).toBeGreaterThan(180);
    const change = await send('Change my budget to ₹180 including fees');
    expect(change.reply).toContain('₹180');
    expect(await history()).toMatchObject({
      pending: null,
      constraints: { max: 180 },
      cart: { total: old.cart.total },
    });
    expect((await send('yes', old.reply_id)).status).toBe('STALE');
    expect((await send('checkout')).status).toBe('BLOCKED');
    expect((await history()).pending).toBeNull();
    expect(model).not.toHaveBeenCalled();
  });

  it('keeps a numeric cap when Gemini interprets an unfamiliar correction as cheaper', async () => {
    const { send, history } = await shopper(profile);
    await send('Find idli under ₹350');
    model.mockResolvedValueOnce({
      content: { role: 'model', parts: [{ text: 'CHEAPER' }] },
    });
    const result = await send(
      'My wallet is feeling the pinch. Something cheaper? ₹180 including fees.',
    );
    expect(result.status).toBe('MATCHES');
    expect(result.reply).toContain('₹180');
    expect(result.dishes.length).toBeGreaterThan(0);
    for (const d of result.dishes) expect(d.price).toBeLessThanOrEqual(180);
    expect((await history()).constraints.max).toBe(180);
    expect(model).toHaveBeenCalledTimes(1);
  });
});
