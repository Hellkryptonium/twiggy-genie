import { describe, expect, it } from 'vitest';
import { loadDataset, validateDataset } from './dataset.ts';

describe('Twiggy v1', () => {
  const data = loadDataset();

  it('preserves the IDs used by external clients and the full fixture set', () => {
    expect(data.restaurants).toHaveLength(120);
    expect(data.dishes).toHaveLength(3000);
    expect(data.intents).toHaveLength(40);
    expect(data.intents.find((row) => row.id === 5)?.profile.budget).toBe(400);
    expect(data.dishes.find((row) => row.id === 'D0001')).toMatchObject({
      restaurant_id: 'R001',
      name: 'Mysore Masala Dosa',
    });
    expect(data.restaurants.filter((row) => !row.is_open)).toHaveLength(9);
    expect(data.dishes.filter((row) => row.spice_level === 0)).toHaveLength(
      430,
    );
    expect(
      new Set(data.dishes.map((row) => row.restaurant_id + ':' + row.name))
        .size,
    ).toBe(2118);
  });

  it('rejects duplicate IDs even when the record count matches', () => {
    const copy = structuredClone(data);
    copy.dishes[1].id = copy.dishes[0].id;
    expect(() => validateDataset(copy)).toThrow('Duplicate ID in dishes');
  });

  it('rejects orphaned dishes', () => {
    const copy = structuredClone(data);
    copy.dishes[0].restaurant_id = 'R999';
    expect(() => validateDataset(copy)).toThrow('Unknown restaurant');
  });

  it('rejects a dish moved between two valid menus', () => {
    const copy = structuredClone(data);
    copy.dishes[0].restaurant_id = 'R002';
    expect(() => validateDataset(copy)).toThrow('Expected 25 dishes');
  });

  it('rejects unknown allergens instead of dropping them', () => {
    const copy = structuredClone(data);
    Object.assign(copy.dishes[0], { allergens: ['unknown'] });
    expect(() => validateDataset(copy)).toThrow(/allergens/);
  });

  it('requires an outcome for every evaluation case', () => {
    const copy = structuredClone(data);
    copy.intents[0].expect = {};
    expect(() => validateDataset(copy)).toThrow('Missing expected outcome');
  });
});
