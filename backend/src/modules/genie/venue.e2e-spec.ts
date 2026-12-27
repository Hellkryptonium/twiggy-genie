import { mealShoppers } from '../../../test/meal-shopper.js';

describe('Searching by dish and venue', () => {
  const { shopper, model } = mealShoppers();

  it('keeps an unnumbered venue with the dish and checks the shopper’s city', async () => {
    const text = 'chicken kathi roll dosa cafe';
    const local = await shopper({ city: 'Bengaluru', diet: 'nonveg' });
    expect(await local.send(text)).toMatchObject({
      status: 'UNAVAILABLE',
      reply: expect.stringMatching(/Dosa Cafe.*Bengaluru/),
    });
    expect(model).not.toHaveBeenCalled();
    const delhi = await shopper({ city: 'Delhi', diet: 'nonveg' });
    const result = await delhi.send(text);
    expect(result.status).toBe('MATCHES');
    expect(result.dishes.length).toBeGreaterThan(0);
    for (const dish of result.dishes)
      expect(dish).toMatchObject({
        restaurant_id: 'R021',
        name: expect.stringMatching(/^Chicken Kathi Roll/),
      });
    expect(model).not.toHaveBeenCalled();
  });
});
