import { Test, TestingModule } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { resolve } from 'node:path';
import request from 'supertest';
import { AppModule } from '../../app.module.js';
import { configureApp } from '../../configure-app.js';
import { serveFrontend } from '../../serve-frontend.js';

describe('Frontend and API routing (e2e)', () => {
  let app: NestExpressApplication;

  beforeEach(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication<NestExpressApplication>();
    configureApp(app);
    // Use the source HTML so the API suite can run before the production build.
    serveFrontend(app, resolve(import.meta.dirname, '../../../../frontend'));
    await app.init();
  });

  it('/api/health (GET)', () => {
    return request(app.getHttpServer())
      .get('/api/health')
      .expect(200)
      .expect({ status: 'ok' });
  });

  it('serves the app on page refresh and keeps other requests out of the fallback', async () => {
    const api = request(app.getHttpServer());
    for (const path of ['/', '/profile']) {
      await api
        .get(path)
        .accept('html')
        .expect(200, /<title>Twiggy Genie<\/title>/);
    }
    await api.get('/api/missing').accept('html').expect(404);
    await api.get('/mcp').accept('html').expect(401);
    await api.get('/assets/missing.js').expect(404);
    await api.get('/profile').accept('json').expect(404);
    await api.post('/profile').expect(404);
  });

  afterEach(async () => {
    await app.close();
  });
});
