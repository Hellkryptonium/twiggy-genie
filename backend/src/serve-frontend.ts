import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

export function serveFrontend(
  app: NestExpressApplication,
  directory = resolve(import.meta.dirname, '../../frontend/dist'),
) {
  const index = join(directory, 'index.html');
  if (!existsSync(index)) return; // API-only development before the first Vite build.

  app.useStaticAssets(join(directory, 'assets'), { prefix: '/assets/' });
  app.use((req: Request, res: Response, next: NextFunction) => {
    // Only browser routes fall back to React. Keep API errors and missing files intact.
    if (
      !['GET', 'HEAD'].includes(req.method) ||
      /^\/(api|mcp|assets)(\/|$)/i.test(req.path) ||
      req.path.includes('.') ||
      !req.accepts('html')
    )
      return next();
    res.sendFile(index);
  });
}
