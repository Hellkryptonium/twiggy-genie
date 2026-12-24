import { existsSync } from 'node:fs';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { configureApp } from './configure-app.js';
import { serveFrontend } from './serve-frontend.js';

async function bootstrap() {
  const env = new URL('../../.env', import.meta.url);
  if (existsSync(env)) process.loadEnvFile(env);
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  configureApp(app);
  serveFrontend(app);
  app.enableShutdownHooks();
  await app.listen(process.env.PORT ?? 3000);
}
await bootstrap();
