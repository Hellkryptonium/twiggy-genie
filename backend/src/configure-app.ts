import { isIP } from 'node:net';
import { RequestMethod, type INestApplication } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { IdentityService } from './modules/identity/identity.service.js';
import { ApiErrors, observeApi } from './api-errors.js';

export function configureApp(app: INestApplication) {
  app.useGlobalFilters(new ApiErrors(app.getHttpAdapter()));
  app.setGlobalPrefix('api', {
    exclude: [{ path: 'mcp', method: RequestMethod.ALL }],
  });
  const identity = app.get(IdentityService);
  const onRender = process.env.RENDER === 'true';
  // Better Auth reads the original request stream before Nest's JSON parser.
  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'private, no-store');
    if (req.path.startsWith('/api/')) observeApi(req, res);
    if (req.headers.origin && req.headers.origin !== identity.origin) {
      return res.status(403).json({ message: 'Untrusted origin' });
    }
    if (req.path.startsWith('/api/auth/')) {
      // Give Better Auth one address. Never pass through a caller's forwarded chain.
      const ip = onRender
        ? req.headers['cf-connecting-ip']
        : req.socket.remoteAddress;
      if (typeof ip === 'string' && isIP(ip))
        req.headers['x-forwarded-for'] = ip;
      else delete req.headers['x-forwarded-for'];
      return identity.handler(req, res).catch(next);
    }
    next();
  });
}
