import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../../app.module.js';
import { configureApp } from '../../configure-app.js';

describe('Better Auth rate limits', () => {
  let app: INestApplication<App>;

  async function start(render: boolean) {
    vi.stubEnv('RENDER', String(render));
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication();
    configureApp(app);
    await app.init();
    return request(app.getHttpServer());
  }

  afterEach(async () => {
    vi.unstubAllEnvs();
    await app?.close();
  });

  // Empty forms reach the limiter but fail validation without creating accounts.
  it('separates Render clients and ignores changes to the forwarded chain', async () => {
    const api = await start(true);
    const attempt = (ip: string, n: number) =>
      api
        .post('/api/auth/sign-in/email')
        .set('CF-Connecting-IP', ip)
        .set('X-Forwarded-For', `192.0.2.${n}, 203.0.113.10`)
        .send({});

    for (let n = 1; n <= 3; n++) await attempt('198.51.100.1', n).expect(400);
    await attempt('198.51.100.1', 4)
      .expect(429)
      .expect('X-Retry-After', /^\d+$/);
    await attempt('2001:db8::2', 5).expect(400);
  });

  it('keeps a shared limit when Render supplies no usable client address', async () => {
    const api = await start(true);
    const attempt = (n: number) =>
      api
        .post('/api/auth/sign-in/email')
        .set('X-Forwarded-For', `192.0.2.${n}`);
    await attempt(1).send({}).expect(400);
    await attempt(2).set('CF-Connecting-IP', 'invalid').send({}).expect(400);
    await attempt(3)
      .set('CF-Connecting-IP', '192.0.2.1, 192.0.2.2')
      .send({})
      .expect(400);
    await attempt(4).send({}).expect(429);
  });

  it('uses the direct socket locally even when both headers change', async () => {
    const api = await start(false);
    for (let n = 1; n <= 4; n++) {
      await api
        .post('/api/auth/sign-up/email')
        .set('CF-Connecting-IP', `198.51.100.${n}`)
        .set('X-Forwarded-For', `192.0.2.${n}`)
        .send({})
        .expect(n === 4 ? 429 : 400);
    }
  });
});
