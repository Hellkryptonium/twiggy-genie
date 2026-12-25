import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { dishes, restaurants } from '@twiggy/database';
import { and, eq, getTableColumns, min } from 'drizzle-orm';
import { Database } from '../../database/database.service.js';
import {
  allergenName,
  normalizeAllergen,
  type Profile,
} from '../identity/profile.js';
import { type Search, type Menu, type RestaurantResult } from './contracts.js';
import { allowsDish, HIGH_VALUE, travelMinutes } from './policy.js';

@Injectable()
export class CatalogueService {
  constructor(@Inject(Database) private readonly database: Database) {}

  async search(profile: Profile, input: Search) {
    const constraints = this.validateFilters(input);
    const quantity = input.quantity ?? 1;
    const budget = Math.min(input.max_total ?? profile.budget, profile.budget);
    const cap = Math.floor(budget / quantity);
    const overBudget = () => ({
      restaurants: [],
      budget_warning: {
        code: 'BUDGET_EXCEEDED' as const,
        budget,
        quantity,
        max_unit_price: cap,
        second_confirmation_above: HIGH_VALUE,
        message: `₹${budget} allows ₹${cap} per portion for ${quantity}. That won't cover this request. Orders above ₹${HIGH_VALUE.toLocaleString('en-IN')} need a second approval. How many portions should I check instead?`,
      },
    });
    // A lower bound can rule out the entire request before checking a city.
    // Never use it as a quote or as evidence that a dish is available.
    if (quantity > 1) {
      const [floor] = await this.database.db
        .select({ price: min(dishes.price) })
        .from(dishes);
      if (floor.price !== null && cap < floor.price) return overBudget();
    }
    const matches = await this.matches(profile, constraints);
    const affordable = matches
      .map((r) => ({ ...r, dishes: r.dishes.filter((d) => d.price <= cap) }))
      .filter((r) => r.dishes.length);
    if (matches.length && !affordable.length) return overBudget();
    return {
      restaurants: affordable
        .slice(0, input.limit ?? 10)
        .map((r) => ({ ...r, dishes: r.dishes.slice(0, 3) })),
    };
  }

  async menu(profile: Profile, input: Menu) {
    const [restaurant] = await this.matches(
      profile,
      this.validateFilters(input),
      input.restaurant_id,
    );
    if (!restaurant)
      throw new NotFoundException('Restaurant unavailable in your city');
    return { restaurant };
  }

  private validateFilters(input: Search) {
    const allergens = input.allergens?.map((value) => {
      const result = allergenName.safeParse(normalizeAllergen(value));
      if (!result.success) throw new BadRequestException('Unknown allergen');
      return result.data;
    });
    if (
      (input.min_price ?? 0) > (input.max_price ?? Infinity) ||
      (input.min_spice ?? 0) > (input.max_spice ?? 5)
    )
      throw new BadRequestException('Invalid filter range');
    return { ...input, allergens };
  }

  private async matches(
    profile: Profile,
    input: ReturnType<CatalogueService['validateFilters']>,
    restaurantId?: string,
  ) {
    const city = input.city?.toLowerCase();
    if (
      city &&
      (city === 'bangalore' ? 'bengaluru' : city) !== profile.city.toLowerCase()
    )
      return [];
    const query = input.query?.toLowerCase();
    const cuisine = input.cuisine?.toLowerCase();
    // Only load the requested city's open menus. Omit free-text descriptions at the SQL boundary.
    const { description: _description, ...fields } =
      getTableColumns(restaurants);
    const rows = await this.database.db
      .select({ restaurant: fields, dish: dishes })
      .from(restaurants)
      .innerJoin(dishes, eq(restaurants.id, dishes.restaurant_id))
      .where(
        and(
          eq(restaurants.city, profile.city),
          eq(restaurants.is_open, true),
          restaurantId ? eq(restaurants.id, restaurantId) : undefined,
        ),
      );
    const groups = new Map<string, RestaurantResult>();
    for (const { restaurant: r, dish } of rows) {
      if (
        r.rating < (input.min_rating ?? 0) ||
        (cuisine && !r.cuisine.toLowerCase().includes(cuisine))
      )
        continue;
      let group = groups.get(r.id);
      if (!group) {
        group = {
          id: r.id,
          name: r.name,
          city: profile.city,
          cuisine: r.cuisine,
          rating: r.rating,
          is_open: true,
          travel_minutes: travelMinutes(profile, r),
          dishes: [],
        };
        groups.set(r.id, group);
      }
      if (!allowsDish(profile, r, dish, input)) continue;
      if (input.nonveg_only && dish.veg_type !== 'nonveg') continue;
      if (
        query &&
        ![r.name, r.cuisine, dish.name].some((name) =>
          name.toLowerCase().includes(query),
        )
      )
        continue;
      const eta = dish.prep_minutes + group.travel_minutes;
      if (
        dish.price < (input.min_price ?? 0) ||
        dish.spice_level < (input.min_spice ?? 0) ||
        dish.spice_level > (input.max_spice ?? 5) ||
        eta > (input.max_eta_minutes ?? Infinity)
      )
        continue;
      const { restaurant_id: _restaurantId, ...item } = dish;
      group.dishes.push({ ...item, eta_minutes: eta });
    }
    const results = [...groups.values()].filter(
      (r) => restaurantId || r.dishes.length,
    );
    for (const r of results)
      r.dishes.sort(
        (a, b) =>
          b.rating - a.rating || a.price - b.price || a.id.localeCompare(b.id),
      );
    return results.sort(
      (a, b) =>
        b.rating - a.rating ||
        a.travel_minutes - b.travel_minutes ||
        a.id.localeCompare(b.id),
    );
  }
}
