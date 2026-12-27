import { Logger } from '@nestjs/common';
import { WeatherService } from './weather.js';

const now = Date.parse('2026-01-01T14:30:00Z');
function report(temperature: number, code: number, time = now / 1000) {
  return Response.json({
    current_units: {
      time: 'unixtime',
      temperature_2m: '°C',
      weather_code: 'wmo code',
    },
    current: { time, temperature_2m: temperature, weather_code: code },
  });
}

describe('Open-Meteo city conditions', () => {
  const request = vi.fn();
  const log = vi.fn();
  const warn = vi.fn();
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(now);
    vi.stubGlobal('fetch', request.mockReset());
    vi.spyOn(Logger, 'log').mockImplementation(log.mockClear());
    vi.spyOn(Logger, 'warn').mockImplementation(warn.mockClear());
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it.each([
    [36, 61, 'rain'],
    [18, 51, 'rain'],
    [24, 82, 'rain'],
    [32, 0, 'hot'],
    [18, 3, 'cool'],
    [31.9, 1, undefined],
    [18.1, 2, undefined],
  ])('maps %s°C and code %s to %s', async (degrees, code, hint) => {
    request.mockResolvedValueOnce(report(degrees, code));
    const weather = new WeatherService();
    expect(await weather.forCity('Mumbai')).toBe(hint);
    expect(await weather.forCity('Mumbai')).toBe(hint);
    expect(request).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledExactlyOnceWith(
      {
        code: 'WEATHER_OK',
        city: 'Mumbai',
        hint: hint ?? 'neutral',
        elapsedMs: expect.any(Number),
      },
      'WeatherService',
    );
    expect(warn).not.toHaveBeenCalled();
  });

  it('sends only city-centre coordinates and fixed fields, sharing each city request for 15 minutes', async () => {
    const weather = new WeatherService();
    request
      .mockResolvedValueOnce(report(26, 63))
      .mockResolvedValueOnce(report(32, 0));
    expect(
      await Promise.all([
        weather.forCity('Mumbai'),
        weather.forCity('Mumbai'),
        weather.forCity('Delhi'),
      ]),
    ).toEqual(['rain', 'rain', 'hot']);
    expect(request.mock.calls[0][0].toString()).toBe(
      'https://api.open-meteo.com/v1/forecast?latitude=19.05897&longitude=72.87822&current=temperature_2m%2Cweather_code&timeformat=unixtime',
    );
    expect(request.mock.calls[0][1]).toEqual({
      signal: expect.any(AbortSignal),
    });
    expect(request.mock.calls[1][0].searchParams.get('latitude')).toBe(
      '28.62248',
    );
    vi.setSystemTime(now + 899_999);
    expect(await weather.forCity('Mumbai')).toBe('rain');
    expect(request).toHaveBeenCalledTimes(2);
    vi.setSystemTime(now + 900_000);
    request.mockResolvedValueOnce(report(18, 0, Date.now() / 1000));
    expect(await weather.forCity('Mumbai')).toBe('cool');
    expect(request).toHaveBeenCalledTimes(3);
  });

  it('uses a 2.5 second timeout, backs off and recovers without retrying the turn', async () => {
    const weather = new WeatherService();
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    request.mockRejectedValueOnce(new DOMException('Timeout', 'TimeoutError'));
    expect(await weather.forCity('Mumbai')).toBeUndefined();
    expect(timeout).toHaveBeenCalledWith(2500);
    vi.setSystemTime(now + 59_999);
    expect(await weather.forCity('Mumbai')).toBeUndefined();
    expect(request).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      {
        code: 'WEATHER_TIMEOUT',
        city: 'Mumbai',
        elapsedMs: expect.any(Number),
      },
      'WeatherService',
    );
    expect(log).not.toHaveBeenCalled();
    vi.setSystemTime(now + 60_000);
    request.mockResolvedValueOnce(report(33, 0));
    expect(await weather.forCity('Mumbai')).toBe('hot');
    expect(request).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      new Response('private body', { status: 429 }),
      { code: 'WEATHER_HTTP_ERROR', status: 429 },
    ],
    [new Response('not JSON'), { code: 'WEATHER_INVALID' }],
    [
      Response.json({ current: { temperature_2m: 40 } }),
      { code: 'WEATHER_INVALID' },
    ],
    [report(24, 123), { code: 'WEATHER_INVALID' }],
    [report(80, 1), { code: 'WEATHER_INVALID' }],
    [report(33, 61, now / 1000 - 1800), { code: 'WEATHER_STALE' }],
    [report(33, 61, now / 1000 + 1800), { code: 'WEATHER_STALE' }],
  ])(
    'logs a safe reason and falls back for report %#',
    async (response, failure) => {
      request.mockResolvedValueOnce(response);
      expect(await new WeatherService().forCity('Chennai')).toBeUndefined();
      expect(warn).toHaveBeenCalledExactlyOnceWith(
        { ...failure, city: 'Chennai', elapsedMs: expect.any(Number) },
        'WeatherService',
      );
      expect(log).not.toHaveBeenCalled();
    },
  );

  it('shares a failed lookup without logging the exception or repeating the warning', async () => {
    request.mockRejectedValueOnce(new TypeError('private network details'));
    const weather = new WeatherService();
    expect(
      await Promise.all([weather.forCity('Delhi'), weather.forCity('Delhi')]),
    ).toEqual([undefined, undefined]);
    expect(request).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      { code: 'WEATHER_NETWORK', city: 'Delhi', elapsedMs: expect.any(Number) },
      'WeatherService',
    );
    expect(log).not.toHaveBeenCalled();
  });
});
