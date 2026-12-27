import { mealPeriod, rankMeals } from './meal-time.js';

describe('Meal preferences in the delivery city', () => {
  it.each([
    ['18:29', 'late night'],
    ['18:30', 'late night'],
    ['23:29', 'late night'],
    ['23:30', 'breakfast'],
    ['05:29', 'breakfast'],
    ['05:30', 'lunch'],
    ['10:29', 'lunch'],
    ['10:30', 'snack'],
    ['13:29', 'snack'],
    ['13:30', 'dinner'],
    ['17:29', 'dinner'],
    ['17:30', 'late night'],
  ])('maps %s UTC to %s in India', (time, period) => {
    expect(mealPeriod(new Date('2026-01-01T' + time + ':00Z'))).toBe(period);
  });

  const dishes = [
    'Veg Thali',
    'Idli Sambar (Regular)',
    'Dabeli',
    'Medu Vada',
  ].map((name) => ({ name }));
  it('keeps the original order within both groups and retains every eligible dish', () => {
    expect(rankMeals(dishes, 'breakfast')).toEqual({
      dishes: [dishes[1], dishes[3], dishes[0], dishes[2]],
      preferred: true,
    });
    expect(dishes[0].name).toBe('Veg Thali');
  });
  it('uses the catalogue order after hours or when no preferred options qualify', () => {
    for (const period of ['late night', 'dinner'] as const)
      expect(rankMeals(dishes, period)).toEqual({ dishes, preferred: false });
    expect(rankMeals([], 'lunch').dishes).toEqual([]);
  });
  it('uses weather only within the current meal and keeps every eligible option', () => {
    const options = [
      'Millet Khichdi',
      'Veg Thali',
      'Quinoa Salad',
      'Lemon Rice',
      'Veg Dum Biryani',
    ].map((name) => ({ name }));
    expect(rankMeals(options, 'lunch', 'hot').dishes).toEqual([
      options[2],
      options[3],
      options[1],
      options[4],
      options[0],
    ]);
    expect(rankMeals(options, 'lunch', 'rain')).toEqual(
      rankMeals(options, 'lunch'),
    );
    expect(rankMeals(options, 'late night', 'rain').dishes).toEqual(options);
  });
});
