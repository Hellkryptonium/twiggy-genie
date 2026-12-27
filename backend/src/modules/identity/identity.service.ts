import { createHash, randomBytes } from 'node:crypto';
import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  PreconditionFailedException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  profiles,
  confirmations,
  sharedOrderItems,
  user,
  session,
  account,
  verification,
} from '@twiggy/database';
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { fromNodeHeaders, toNodeHandler } from 'better-auth/node';
import { and, eq, gt, inArray, or } from 'drizzle-orm';
import type { Request } from 'express';
import type { z } from 'zod';
import { Database } from '../../database/database.service.js';
import { demo } from './demo.js';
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

export function profileTag(profile: Profile) {
  return '"' + digest(JSON.stringify(profile)) + '"';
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
      user: {
        additionalFields: {
          demoExpiresAt: { type: 'date', required: false, input: false },
        },
      },
      plugins: [demo(database.db)],
      rateLimit: {
        enabled: true,
        customRules: { '/demo': { window: 60, max: 5 } },
      },
    });
    this.handler = toNodeHandler(this.auth);
  }

  private async webSession(req: Pick<Request, 'headers'>) {
    const current = await this.auth.api.getSession({
      headers: fromNodeHeaders(req.headers),
    });
    if (
      !current ||
      (current.user.demoExpiresAt && current.user.demoExpiresAt <= new Date())
    )
      throw new UnauthorizedException();
    // An unfinished profile has no ID or ETag to detect a switch in another tab.
    const expected = req.headers['x-user-id'];
    if (expected !== undefined && expected !== current.user.id)
      throw new ConflictException('Active account changed');
    return current;
  }

  async webUser(req: Pick<Request, 'headers'>) {
    return (await this.webSession(req)).user.id;
  }

  async saveProfile(
    userId: string,
    data: z.infer<typeof webProfile>,
    createOnly = false,
    ifMatch?: string,
  ) {
    return this.database.db.transaction(async (tx) => {
      // Compare under the same lock used by checkout, including the profile ID.
      if (ifMatch !== undefined) {
        const [current] = await tx
          .select()
          .from(profiles)
          .where(eq(profiles.userId, userId))
          .for('update');
        if (!current || profileTag(publicProfile(current)) !== ifMatch)
          throw new PreconditionFailedException('Profile changed');
      }
      const insert = tx.insert(profiles).values({ ...data, userId });
      // Two setup tabs can see the same missing profile. Only the first may create it.
      const [row] = await (
        createOnly
          ? insert.onConflictDoNothing({ target: profiles.userId })
          : insert.onConflictDoUpdate({ target: profiles.userId, set: data })
      ).returning();
      if (!row) throw new PreconditionFailedException('Profile already exists');
      // A contributor's new restrictions can also invalidate an owner's preview.
      const contributed = tx
        .select({ id: sharedOrderItems.sharedOrderId })
        .from(sharedOrderItems)
        .where(eq(sharedOrderItems.profileId, row.id));
      await tx
        .delete(confirmations)
        .where(
          or(
            eq(confirmations.profileId, row.id),
            inArray(confirmations.sharedOrderId, contributed),
          ),
        );
      return publicProfile(row);
    });
  }

  async createEvaluation(data: z.infer<typeof evalProfile>) {
    const { token, fields } = issueToken();
    await this.database.db.insert(profiles).values({ ...data, ...fields });
    return { token };
  }

  async rotateToken(req: Request) {
    const { user } = await this.webSession(req);
    const { token, fields } = issueToken();
    if (user.demoExpiresAt) fields.tokenExpiresAt = user.demoExpiresAt;
    const [row] = await this.database.db
      .update(profiles)
      .set(fields)
      .where(eq(profiles.userId, user.id))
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
    return (await this.webContext(req)).profile;
  }

  async webContext(req: Pick<Request, 'headers'>) {
    const { user, session } = await this.webSession(req);
    const [row] = await this.database.db
      .select()
      .from(profiles)
      .where(eq(profiles.userId, user.id));
    return { profile: publicProfile(row), sessionId: session.id };
  }
}
