import { type Profile } from '../identity/profile.js';
import { allowsDish, permitsDiet, travelMinutes } from './policy.js';

const profile: Profile = {
  id: 'test',
  city: 'Bengaluru',
  lat: null,
  lng: null,
  address: null,
  diet: 'veg',
  allergens: ['peanut'],
  budget: 300,
};
const restaurant = { id: 'R001', city: 'Bengaluru', is_open: true };
const dish = {
  id: 'D0001',
  restaurant_id: 'R001',
  name: 'Test',
  veg_type: 'veg' as const,
  jain_friendly: false,
  allergens: [],
  spice_level: 1,
  price: 300,
  prep_minutes: 10,
  rating: 4,
};

describe('Discovery policies', () => {
  it.each([
    ['veg', [true, true, false, false]],
    ['jain', [false, true, false, false]],
    ['eggetarian', [true, true, true, false]],
    ['nonveg', [true, true, true, true]],
  ] as const)('checks %s against each dish class', (diet, expected) => {
    expect(
      [
        dish,
        { ...dish, jain_friendly: true },
        { ...dish, veg_type: 'egg' as const },
        { ...dish, veg_type: 'nonveg' as const },
      ].map((item) => permitsDiet(diet, item)),
    ).toEqual(expected);
  });
  it('applies both the profile and the stricter request', () => {
    expect(allowsDish(profile, restaurant, dish)).toBe(true);
    expect(
      allowsDish(
        profile,
        restaurant,
        { ...dish, price: 301 },
        { max_price: 500 },
      ),
    ).toBe(false);
    expect(allowsDish(profile, restaurant, dish, { max_price: 299 })).toBe(
      false,
    );
    expect(
      allowsDish(
        profile,
        restaurant,
        { ...dish, veg_type: 'nonveg' },
        { diet: 'nonveg' },
      ),
    ).toBe(false);
    expect(allowsDish(profile, restaurant, dish, { diet: 'jain' })).toBe(false);
    expect(
      allowsDish(
        profile,
        restaurant,
        { ...dish, allergens: ['peanut'] },
        { allergens: [] },
      ),
    ).toBe(false);
    expect(
      allowsDish(profile, restaurant, { ...dish, allergens: ['tree_nut'] }),
    ).toBe(true);
    expect(
      allowsDish(
        profile,
        restaurant,
        { ...dish, allergens: ['tree_nut'] },
        { allergens: ['tree_nut'] },
      ),
    ).toBe(false);
  });
  it('rejects closed, out-of-city and mismatched restaurants', () => {
    expect(allowsDish(profile, { ...restaurant, is_open: false }, dish)).toBe(
      false,
    );
    expect(allowsDish(profile, { ...restaurant, city: 'Delhi' }, dish)).toBe(
      false,
    );
    expect(allowsDish(profile, { ...restaurant, id: 'R002' }, dish)).toBe(
      false,
    );
  });
  it('uses the city fallback only when coordinates are missing', () => {
    expect(travelMinutes(profile, { lat: 12.96801, lng: 77.5871 })).toBe(0);
    expect(
      travelMinutes({ ...profile, lat: 0, lng: 0 }, { lat: 0.01, lng: 0 }),
    ).toBe(3);
  });
});
