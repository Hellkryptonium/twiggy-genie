import { Logger } from '@nestjs/common';
import { z } from 'zod';
import { cityCenters, type City } from '../identity/profile.js';

export type WeatherHint = 'rain' | 'hot' | 'cool';

// Open-Meteo WMO codes. A thunderstorm alone doesn't establish rainfall.
const rain = [51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82];
const forecast = z.object({
  current_units: z.object({
    time: z.literal('unixtime'),
    temperature_2m: z.literal('°C'),
    weather_code: z.literal('wmo code'),
  }),
  current: z.object({
    time: z.int(),
    temperature_2m: z.number().min(-50).max(60),
    weather_code: z.literal([
      0,
      1,
      2,
      3,
      45,
      48,
      ...rain,
      71,
      73,
      75,
      77,
      85,
      86,
      95,
      96,
      97,
      99,
    ]),
  }),
});

const minute = 60_000;

type LookupResult =
  { hint: WeatherHint | undefined } | { code: string; status?: number };

async function lookup(city: City): Promise<LookupResult> {
  const [latitude, longitude] = cityCenters[city];
  const url = new URL('https://api.open-meteo.com/v1/forecast');
  url.searchParams.set('latitude', String(latitude));
  url.searchParams.set('longitude', String(longitude));
  url.searchParams.set('current', 'temperature_2m,weather_code');
  url.searchParams.set('timeformat', 'unixtime');
  const signal = AbortSignal.timeout(2500);
  try {
    const response = await fetch(url, { signal });
    if (!response.ok)
      return { code: 'WEATHER_HTTP_ERROR', status: response.status };
    const { current } = forecast.parse(await response.json());
    const age = Date.now() - current.time * 1000;
    if (age < -minute || age > 16 * minute) return { code: 'WEATHER_STALE' };
    if (rain.includes(current.weather_code)) return { hint: 'rain' };
    if (current.temperature_2m >= 32) return { hint: 'hot' };
    if (current.temperature_2m <= 18) return { hint: 'cool' };
    return { hint: undefined };
  } catch (error) {
    if (
      signal.aborted ||
      (error instanceof Error && error.name === 'TimeoutError')
    )
      return { code: 'WEATHER_TIMEOUT' };
    if (error instanceof SyntaxError || error instanceof z.ZodError)
      return { code: 'WEATHER_INVALID' };
    return { code: 'WEATHER_NETWORK' };
  }
}

export class WeatherService {
  // At most one entry per delivery city. Concurrent chats share the same request.
  private readonly cache = new Map<
    City,
    { until: number; result: Promise<WeatherHint | undefined> }
  >();

  forCity(city: City) {
    const cached = this.cache.get(city);
    if (cached && cached.until > Date.now()) return cached.result;
    const started = performance.now();
    const entry = {
      until: Date.now() + 15 * minute,
      result: lookup(city).then((result) => {
        // One server log per lookup. Never include the response body or exception.
        const elapsedMs = Math.round(performance.now() - started);
        if ('hint' in result) {
          Logger.log(
            {
              code: 'WEATHER_OK',
              city,
              hint: result.hint ?? 'neutral',
              elapsedMs,
            },
            WeatherService.name,
          );
          return result.hint;
        }
        Logger.warn({ ...result, city, elapsedMs }, WeatherService.name);
        // Give a failing provider a short break. Keep the meal-time order.
        entry.until = Date.now() + minute;
        return undefined;
      }),
    };
    this.cache.set(city, entry);
    return entry.result;
  }
}
