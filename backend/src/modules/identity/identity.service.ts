import { createHash, randomBytes } from 'node:crypto';
import {
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  profiles,
  confirmations,
  user,
  session,
  account,
  verification,
} from '@twiggy/database';
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { fromNodeHeaders, toNodeHandler } from 'better-auth/node';
import { and, eq, gt } from 'drizzle-orm';
import type { Request } from 'express';
import type { z } from 'zod';
import { Database } from '../../database/database.service.js';
import {
  cityName,
  type evalProfile,
  type webProfile,
  type Profile,
} from './profile.js';

function digest(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

function issueToken() {
  const token = randomBytes(32).toString('base64url');
  return {
    token,
    fields: {
      tokenHash: digest(token),
      tokenExpiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    },
  };
}

export function publicProfile(row?: typeof profiles.$inferSelect): Profile {
  if (!row) throw new NotFoundException('Complete your profile first');
  const { id, address, city, diet, allergens, budget, lat, lng } = row;
  return {
    id,
    address,
    city: cityName.parse(city),
    diet,
    allergens,
    budget,
    lat,
    lng,
  };
}

@Injectable()
export class IdentityService {
  private readonly auth;
  readonly handler;
  readonly origin: string;

  constructor(@Inject(Database) private readonly database: Database) {
    const secret = process.env.BETTER_AUTH_SECRET;
    const url = process.env.BETTER_AUTH_URL;
    if (!secret || secret.length < 32 || !url)
      throw new Error(
        'Set BETTER_AUTH_URL and a random BETTER_AUTH_SECRET (32+ characters)',
      );
    this.origin = new URL(url).origin;
    this.auth = betterAuth({
      baseURL: this.origin,
      secret,
      database: drizzleAdapter(database.db, {
        provider: 'pg',
        schema: { user, session, account, verification },
      }),
      emailAndPassword: { enabled: true },
      rateLimit: { enabled: true },
    });
    this.handler = toNodeHandler(this.auth);
  }

  async webUser(req: Request) {
    const current = await this.auth.api.getSession({
      headers: fromNodeHeaders(req.headers),
    });
    if (!current) throw new UnauthorizedException();
    return current.user.id;
  }

  async saveProfile(userId: string, data: z.infer<typeof webProfile>) {
    return this.database.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(profiles)
        .values({ ...data, userId })
        .onConflictDoUpdate({ target: profiles.userId, set: data })
        .returning();
      await tx.delete(confirmations).where(eq(confirmations.profileId, row.id));
      return publicProfile(row);
    });
  }

  async createEvaluation(data: z.infer<typeof evalProfile>) {
    const { token, fields } = issueToken();
    await this.database.db.insert(profiles).values({ ...data, ...fields });
    return { token };
  }

  async rotateToken(userId: string) {
    const { token, fields } = issueToken();
    const [row] = await this.database.db
      .update(profiles)
      .set(fields)
      .where(eq(profiles.userId, userId))
      .returning({ id: profiles.id });
    if (!row) throw new NotFoundException('Complete your profile first');
    return { token };
  }

  async profile(req: Request, bearerOnly = false) {
    const header = req.headers.authorization;
    if (bearerOnly || header !== undefined) {
      const token = /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(header ?? '')?.[1];
      if (!token) throw new UnauthorizedException();
      const [row] = await this.database.db
        .select()
        .from(profiles)
        .where(
          and(
            eq(profiles.tokenHash, digest(token)),
            gt(profiles.tokenExpiresAt, new Date()),
          ),
        );
      if (!row) throw new UnauthorizedException();
      return publicProfile(row);
    }
    const userId = await this.webUser(req);
    const [row] = await this.database.db
      .select()
      .from(profiles)
      .where(eq(profiles.userId, userId));
    return publicProfile(row);
  }
}
