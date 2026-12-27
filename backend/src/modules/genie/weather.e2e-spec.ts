import { mealShoppers } from '../../../test/meal-shopper.js';
import type { Choice } from './request.js';

describe('Weather and meal suggestions through MCP', () => {
  const { clock, shopper, model, weather } = mealShoppers();

  it('ranks Mumbai meals in rain, heat and cool weather, then falls back to the same dinner', async () => {
    const { send, history } = await shopper();
    clock.time = '20:00';
    const baseline = await send('Suggest a meal');
    weather.mockResolvedValueOnce('rain');
    const rain = await send('Suggest something for this weather');
    expect(rain.weather_used).toBe(true);
    expect(rain.reply).toContain('Rain reported in Mumbai');
    expect(rain.reply).toContain('Millet Khichdi for dinner');
    expect(rain.dishes[0].name).toContain('Millet Khichdi');
    expect(rain.dishes[1]).toEqual(baseline.dishes[0]);
    expect((await history()).turns.at(-1).weather_used).toBe(true);
    const fallback = await send('Suggest a meal');
    expect(fallback).toEqual(baseline);
    expect(fallback.weather_used).toBeUndefined();
    clock.time = '12:30';
    weather.mockResolvedValueOnce('hot');
    const lunch = await send('Suggest a meal');
    expect(lunch.dishes[0].name).toMatch(/Salad|Lemon Rice/);
    clock.time = '08:00';
    weather.mockResolvedValueOnce('cool');
    const breakfast = await send('What should I eat in this weather?');
    expect(breakfast.dishes[0].name).toContain('Rava Upma');
    expect(weather).toHaveBeenCalledTimes(5);
    expect(weather).toHaveBeenCalledWith('Mumbai');
    expect(model).not.toHaveBeenCalled();
    expect(await history()).toMatchObject({
      pending: null,
      cart: { total: 0 },
    });
  });

  it('keeps weather off explicit requests, more, selection and approval', async () => {
    const { send, history } = await shopper();
    weather.mockResolvedValue('rain');
    clock.time = '20:00';
    expect((await send('Suggest dinner')).dishes[0].name).toContain(
      'Veg Dum Biryani',
    );
    for (const dish of (await send('Find biryani')).dishes)
      expect(dish.name).toMatch(/biryani/i);
    await send('My usual');
    clock.time = '00:00';
    await send('Suggest a meal');
    expect(weather).not.toHaveBeenCalled();
    clock.time = '20:00';
    const first = await send('Suggest a meal');
    expect(first.dishes[0].name).toContain('Millet Khichdi');
    weather.mockResolvedValue('hot');
    clock.time = '12:30';
    const more = await send('more');
    expect(more.status).toBe('MATCHES');
    expect(more.weather_used).toBe(true);
    for (const dish of more.dishes)
      expect(first.dishes.map((d: Choice) => d.id)).not.toContain(dish.id);
    const preview = await send('second one');
    expect(preview.status).toBe('PREVIEW');
    expect(preview.cart.items[0].dish_id).toBe(more.dishes[1].id);
    expect((await history()).pending.reply_id).toBe(preview.reply_id);
    expect((await send('yes', preview.reply_id)).status).toBe('PLACED');
    expect(weather).toHaveBeenCalledTimes(1);
    expect(model).not.toHaveBeenCalled();
  });

  it('keeps the strict price, diet and allergen checks in rain', async () => {
    const { send } = await shopper();
    clock.time = '20:00';
    weather.mockResolvedValue('rain');
    const dinner = await send('Vegetarian meal without dairy under 270');
    expect(dinner.status).toBe('MATCHES');
    for (const dish of dinner.dishes) {
      expect(dish.veg_type).toBe('veg');
      expect(dish.price).toBeLessThan(270);
      expect(dish.allergens).not.toContain('dairy');
    }
    expect(model).not.toHaveBeenCalled();
    expect(weather).toHaveBeenCalledTimes(1);
    expect((await send('Suggest a meal under ₹10')).status).toBe('UNAVAILABLE');
    expect(weather).toHaveBeenCalledTimes(1);
  });
});
