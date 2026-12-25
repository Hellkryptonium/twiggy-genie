import { Inject, Injectable } from '@nestjs/common';
import { confirmations, genieTurns } from '@twiggy/database';
import { and, desc, eq, gt, isNotNull, sql } from 'drizzle-orm';
import { Database } from '../../database/database.service.js';
import { cartOutput } from '../ordering/contracts.js';
import type { Choice, Constraints, Offer } from './request.js';
import type { Question } from './follow-up.js';

export type Context = {
  trace?: { name: string; ok: boolean }[];
  constraints: Constraints;
  choices: Choice[];
  question?: Question;
  offerAlternatives?: Offer;
  moreQuery?: {
    dish?: string;
    restaurant?: string;
    cuisine?: string;
    meal?: boolean;
    nonvegOnly?: boolean;
  };
};

type Reply = {
  status: string;
  reply: string;
  dishes?: Choice[];
  order_id?: string;
};

@Injectable()
export class Conversation {
  constructor(@Inject(Database) private readonly database: Database) {}

  async recent(profileId: string, limit = 20) {
    const rows = await this.database.db
      .select({
        message: genieTurns.message,
        reply: genieTurns.reply,
        status: genieTurns.status,
        context: genieTurns.context,
        order_id: genieTurns.orderId,
        created_at: genieTurns.createdAt,
      })
      .from(genieTurns)
      .where(eq(genieTurns.profileId, profileId))
      .orderBy(desc(genieTurns.id))
      .limit(limit);
    return rows
      .reverse()
      .map((row) => ({ ...row, context: row.context as Context }));
  }

  async record(
    profileId: string,
    message: string,
    result: Reply,
    context: Context,
  ) {
    await this.database.db.insert(genieTurns).values({
      profileId,
      message,
      reply: result.reply,
      status: result.status,
      orderId: result.order_id,
      context:
        result.status === 'PLACED' || result.status === 'RESET'
          ? { constraints: {}, choices: [], trace: context.trace }
          : context,
    });
  }

  async history(profileId: string, session: string) {
    const turns = await this.recent(profileId);
    const [current] = await this.database.db
      .select({
        reply_id: confirmations.genieReplyId,
        expires_at: confirmations.expiresAt,
        second: confirmations.awaitingSecond,
        cart: confirmations.cart,
      })
      .from(confirmations)
      .where(
        and(
          eq(confirmations.profileId, profileId),
          eq(confirmations.genieSessionId, session),
          isNotNull(confirmations.genieReplyId),
          gt(confirmations.expiresAt, sql`clock_timestamp()`),
        ),
      );
    return {
      turns: turns.map(({ context, ...row }) => ({
        ...row,
        trace: context.trace ?? [],
        can_browse:
          context.offerAlternatives === true ||
          (!!context.offerAlternatives &&
            'quantity' in context.offerAlternatives),
        dishes:
          row.status === 'MATCHES' ||
          (row.status === 'CLARIFY' && context.question?.action.kind === 'swap')
            ? context.choices
            : [],
      })),
      constraints: turns.at(-1)?.context.constraints ?? {},
      pending: current
        ? {
            reply_id: current.reply_id,
            expires_at: current.expires_at,
            status: current.second ? 'SECOND_CONFIRMATION_REQUIRED' : 'PREVIEW',
            cart: cartOutput.parse(current.cart),
          }
        : null,
    };
  }

  // Bind only the preview just issued by MCP, never a replacement from another tab.
  async bind(
    session: string,
    confirmationId: string,
    replyId: string,
    second: boolean,
  ) {
    const [row] = await this.database.db
      .update(confirmations)
      .set({ genieSessionId: session, genieReplyId: replyId })
      .where(
        and(
          eq(confirmations.id, confirmationId),
          eq(confirmations.awaitingSecond, second),
          gt(confirmations.expiresAt, sql`clock_timestamp()`),
        ),
      )
      .returning({ id: confirmations.id });
    return !!row;
  }

  // Clearing and reading the reference in one statement makes a reply single-use.
  async take(
    session: string,
    replyId?: string,
  ): Promise<
    { confirmationId: string; second: boolean; expiresAt: Date } | undefined
  > {
    const [row] = await this.database.db
      .update(confirmations)
      .set({ genieReplyId: null, genieSessionId: null })
      .where(
        and(
          eq(confirmations.genieSessionId, session),
          replyId ? eq(confirmations.genieReplyId, replyId) : undefined,
          gt(confirmations.expiresAt, sql`clock_timestamp()`),
        ),
      )
      .returning({
        confirmationId: confirmations.id,
        second: confirmations.awaitingSecond,
        expiresAt: confirmations.expiresAt,
      });
    return row ?? undefined;
  }
}
