import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { user } from '@twiggy/database';
import { inArray } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/configure-app.js';
import { Database } from '../src/database/database.service.js';
import { GeminiService } from '../src/modules/genie/gemini.js';
import { MealClock } from '../src/modules/genie/meal-time.js';
import { WeatherService } from '../src/modules/genie/weather.js';

export function mealShoppers() {
  let app: INestApplication;
  const emails: string[] = [];
  const model = vi.fn();
  const weather = vi.fn<WeatherService['forCity']>();
  const clock = { time: '08:00' };
  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MealClock)
      .useValue({
        now: () => new Date('2026-01-01T' + clock.time + ':00+05:30'),
      })
      .overrideProvider(WeatherService)
      .useValue({ forCity: weather })
      .overrideProvider(GeminiService)
      .useValue({ turn: model })
      .compile();
    app = mod.createNestApplication();
    configureApp(app);
    await app.init();
  });
  afterAll(async () => {
    try {
      await app
        .get(Database)
        .db.delete(user)
        .where(inArray(user.email, emails));
    } finally {
      await app.close();
    }
  });
  async function shopper(
    profile: { city: string; diet: string } = { city: 'Mumbai', diet: 'veg' },
  ) {
    model.mockReset();
    weather.mockReset().mockResolvedValue(undefined);
    clock.time = '08:00';
    const web = request.agent(app.getHttpServer());
    const email = randomUUID() + '@example.com';
    emails.push(email);
    await web
      .post('/api/auth/sign-up/email')
      .send({ email, name: 'Test', password: randomUUID() })
      .expect(200);
    await web
      .put('/api/profile')
      .send({
        ...profile,
        budget: 600,
        allergens: [],
        address: 'Test street',
      })
      .expect(200);
    const send = async (message: string, reply_to?: string) =>
      (
        await web
          .post('/api/genie/chat')
          .send({ message, reply_to })
          .expect(200)
      ).body;
    const history = async () =>
      (await web.get('/api/genie/history').expect(200)).body;
    return { send, history };
  }
  return { clock, shopper, model, weather };
}
