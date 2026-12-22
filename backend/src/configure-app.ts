import { RequestMethod, type INestApplication } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { IdentityService } from './modules/identity/identity.service.js';

export function configureApp(app: INestApplication) {
  app.setGlobalPrefix('api', {
    exclude: [{ path: 'mcp', method: RequestMethod.ALL }],
  });
  const identity = app.get(IdentityService);
  // Better Auth reads the original request stream before Nest's JSON parser.
  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'private, no-store');
    if (req.headers.origin && req.headers.origin !== identity.origin) {
      return res.status(403).json({ message: 'Untrusted origin' });
    }
    if (req.path.startsWith('/api/auth/'))
      return identity.handler(req, res).catch(next);
    next();
  });
}
