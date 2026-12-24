import { BadRequestException } from '@nestjs/common';
import { allergen, diet, profiles } from '@twiggy/database';
import { z } from 'zod';

export const cityCenters = {
  Bengaluru: [12.96801, 77.5871],
  Mumbai: [19.05897, 72.87822],
  Delhi: [28.62248, 77.21457],
  Hyderabad: [17.38923, 78.48036],
  Chennai: [13.06893, 80.27467],
  Pune: [18.51159, 73.87447],
} as const;

export type City = keyof typeof cityCenters;
export const cityName = z.enum(Object.keys(cityCenters) as City[]);
export const dietName = z.enum(diet.enumValues);
export const allergenName = z.enum(allergen.enumValues);
export type Allergen = z.infer<typeof allergenName>;
export type Profile = Pick<
  typeof profiles.$inferSelect,
  'id' | 'diet' | 'allergens' | 'budget' | 'address' | 'lat' | 'lng'
> & { city: City };

export function normalizeAllergen(value: string) {
  const name = value.trim().toLowerCase().replace(/[ -]+/g, '_');
  switch (name) {
    case 'peanuts':
    case 'groundnut':
    case 'groundnuts':
      return 'peanut';
    case 'tree_nuts':
    case 'treenut':
    case 'treenuts':
      return 'tree_nut';
    case 'eggs':
      return 'egg';
    case 'soya':
    case 'soybean':
      return 'soy';
    case 'milk':
      return 'dairy';
    default:
      return name;
  }
}

const profileFields = z.strictObject({
  diet: dietName,
  budget: z.int().positive().max(2147483647),
  city: z
    .string()
    .transform((value) => {
      const name = value.trim().toLowerCase();
      return name === 'bangalore'
        ? 'Bengaluru'
        : Object.keys(cityCenters).find((key) => key.toLowerCase() === name);
    })
    .pipe(cityName),
  allergens: z
    .array(z.string().transform(normalizeAllergen).pipe(allergenName))
    .max(32)
    .transform((values) => [...new Set(values)]),
});

// Match the evaluation runner when a v1 profile omits its budget.
export const evalProfile = profileFields.extend({
  budget: profileFields.shape.budget.default(1000),
});

export const webProfile = profileFields
  .extend({
    address: z.string().trim().min(1).max(500),
    lat: z.number().min(-90).max(90).nullable().default(null),
    lng: z.number().min(-180).max(180).nullable().default(null),
  })
  .refine(
    (p) => (p.lat === null) === (p.lng === null),
    'Supply lat and lng together',
  );

export function parseInput<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success)
    throw new BadRequestException(
      result.error.issues.map((i) => [i.path.join('.'), i.message].join(' ')),
    );
  return result.data;
}
