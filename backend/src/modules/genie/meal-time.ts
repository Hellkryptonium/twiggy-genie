import type { WeatherHint } from './weather.js';

// All six v1 delivery cities use Indian Standard Time. Only this clock is
// replaced in tests. Login expiry and checkout keep using real time.
export class MealClock {
  now() {
    return new Date();
  }
}

const localHour = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata',
  hour: '2-digit',
  hourCycle: 'h23',
});

export function mealPeriod(at: Date) {
  const hour = Number(localHour.format(at));
  if (hour < 5 || hour >= 23) return 'late night';
  if (hour < 11) return 'breakfast';
  if (hour < 16) return 'lunch';
  if (hour < 19) return 'snack';
  return 'dinner';
}

export type MealPeriod = ReturnType<typeof mealPeriod>;

// v1 has no meal tags. These are preferences among eligible results.
const preferences = {
  breakfast: /\b(?:idli sambar|medu vada|dosa|rava upma|aloo paratha)\b/i,
  lunch:
    /\b(?:veg thali|biryani|lemon rice|fried rice|salad|grilled chicken bowl|chole bhature)\b/i,
  snack:
    /\b(?:dabeli|bhel puri|pani puri|vada pav|pav bhaji|chaat|kathi roll)\b/i,
  dinner:
    /\b(?:biryani|millet khichdi|dal makhani|kadai paneer|paneer butter masala|butter chicken|rogan josh|prawn curry)\b/i,
};

const weatherPreferences = {
  rain: /\b(?:vada pav|pav bhaji|millet khichdi|rava upma)\b/i,
  hot: /\b(?:salad|sprouts chaat|lemon rice|idli sambar)\b/i,
  cool: /\b(?:millet khichdi|rava upma|prawn curry|dal makhani)\b/i,
};

export function rankMeals<T extends { name: string }>(
  dishes: T[],
  period: MealPeriod,
  weather?: WeatherHint,
) {
  const weatherMatches: T[] = [];
  const first: T[] = [];
  const rest: T[] = [];
  for (const dish of dishes) {
    if (period === 'late night' || !preferences[period].test(dish.name))
      rest.push(dish);
    else if (weather && weatherPreferences[weather].test(dish.name))
      weatherMatches.push(dish);
    else first.push(dish);
  }
  if (weatherMatches.length)
    return {
      dishes: weatherMatches.concat(first, rest),
      preferred: true,
      weather,
    };
  return { dishes: first.concat(rest), preferred: first.length > 0 };
}
