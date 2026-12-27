import { randomUUID } from 'node:crypto';
import { profiles, user } from '@twiggy/database';
import type { BetterAuthPlugin } from 'better-auth';
import {
  APIError,
  createAuthEndpoint,
  formCsrfMiddleware,
  getSessionFromCtx,
} from 'better-auth/api';
import { setSessionCookie } from 'better-auth/cookies';
import { eq, lte } from 'drizzle-orm';
import { z } from 'zod';
import type { Database } from '../../database/database.service.js';

// Use the same signed cookie and profile ownership as email sign-in.
export function demo(db: Database['db']): BetterAuthPlugin {
  return {
    id: 'demo',
    endpoints: {
      startDemo: createAuthEndpoint(
        '/demo',
        { method: 'POST', body: z.strictObject({}), use: [formCsrfMiddleware] },
        async (ctx) => {
          if (await getSessionFromCtx(ctx, { disableRefresh: true }))
            throw new APIError('CONFLICT', { message: 'Already signed in' });

          // Regular accounts have no expiry. Cascades remove the demo's private data.
          await db.delete(user).where(lte(user.demoExpiresAt, new Date()));
          const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
          const adapter = ctx.context.internalAdapter;
          const shopper = await adapter.createUser(
            {
              name: 'Demo shopper',
              email: randomUUID() + '@demo.invalid',
              emailVerified: false,
              demoExpiresAt: expiresAt,
            },
            { method: 'anonymous' },
          );
          try {
            await db.insert(profiles).values({
              userId: shopper.id,
              city: 'Bengaluru',
              address: '12 Sample Street, Bengaluru',
              diet: 'veg',
              budget: 600,
              allergens: ['peanut'],
            });
            const session = await adapter.createSession(
              shopper.id,
              true,
              { expiresAt },
              true,
            );
            await setSessionCookie(ctx, { user: shopper, session }, true);
            return ctx.json({ success: true });
          } catch (error) {
            await db.delete(user).where(eq(user.id, shopper.id));
            throw error;
          }
        },
      ),
    },
  };
}
