import {
  Body,
  type ExecutionContext,
  Controller,
  Get,
  HttpException,
  Inject,
  Injectable,
  Logger,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  Throttle,
  ThrottlerGuard,
  type ThrottlerLimitDetail,
} from '@nestjs/throttler';
import { randomUUID } from 'node:crypto';
import { isGeminiCode } from './gemini.js';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { IdentityService } from '../identity/identity.service.js';
import { parseInput } from '../identity/profile.js';
import { GenieService } from './genie.service.js';

const chat = z.strictObject({
  message: z.string().trim().min(1).max(1000),
  reply_to: z.uuid().optional(),
});

// Cart buttons and typed messages share one allowance per signed-in shopper.
@Injectable()
class ChatThrottlerGuard extends ThrottlerGuard {
  @Inject(IdentityService) private readonly identity!: IdentityService;

  protected override throwThrottlingException(
    context: ExecutionContext,
    detail: ThrottlerLimitDetail,
  ) {
    context
      .switchToHttp()
      .getResponse<Response>()
      .setHeader('X-Chat-Rejected', 'before-turn');
    return super.throwThrottlingException(context, detail);
  }

  protected override getTracker(req: Request) {
    return this.identity.webUser(req);
  }
}

@Controller('genie')
export class GenieController {
  constructor(@Inject(GenieService) private readonly genie: GenieService) {}

  @Get('history')
  history(@Req() req: Request) {
    return this.genie.history(req);
  }

  @Post('chat')
  @UseGuards(ChatThrottlerGuard)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async chat(@Req() req: Request, @Body() body: unknown, @Res() res: Response) {
    const input = parseInput(chat, body);
    const requestId = randomUUID();
    res.setHeader('X-Request-Id', requestId);
    const started = performance.now();
    const disconnected = new AbortController();
    res.once('close', () => {
      if (res.writableEnded && res.statusCode < 500) return;
      if (!res.writableEnded) disconnected.abort();
      Logger.warn(
        {
          requestId,
          code: res.writableEnded ? 'CHAT_HTTP_ERROR' : 'CLIENT_DISCONNECTED',
          status: res.headersSent ? res.statusCode : undefined,
          elapsedMs: Math.round(performance.now() - started),
        },
        GenieController.name,
      );
    });
    if (req.get('accept') !== 'application/x-ndjson') {
      res
        .status(200)
        .json(
          await this.genie.chat(req, input, undefined, disconnected.signal),
        );
      return;
    }

    // Only the development client requests counters. Never forward SDK payloads.
    const diagnostics = (usage: unknown) => {
      if (
        req.get('X-Genie-Debug') !== '1' ||
        process.env.NODE_ENV === 'production' ||
        process.env.RENDER === 'true' ||
        !Array.isArray(usage)
      )
        return;
      return {
        calls: usage.length,
        failed: usage.filter((call) => call.error).length,
        ms: Math.round(performance.now() - started),
      };
    };
    // Start only after authentication and the per-profile turn guard succeed.
    const write = (event: object) => {
      if (res.destroyed) return;
      if (!res.headersSent)
        res.status(200).set({
          'Content-Type': 'application/x-ndjson; charset=utf-8',
          'Cache-Control': 'private, no-store, no-transform',
          'X-Accel-Buffering': 'no',
        });
      res.write(JSON.stringify(event) + '\n');
    };
    try {
      const result = await this.genie.chat(
        req,
        input,
        write,
        disconnected.signal,
      );
      write({
        type: 'done',
        diagnostics: diagnostics(result.usage),
        status: result.status,
        order_id: 'order_id' in result ? result.order_id : undefined,
        can_browse: 'can_browse' in result ? result.can_browse : undefined,
        dishes:
          'dishes' in result && result.dishes?.length
            ? result.dishes
            : undefined,
        cart:
          'reply_id' in result && 'cart' in result ? result.cart : undefined,
        expires_at: 'expires_at' in result ? result.expires_at : undefined,
        reply_id: 'reply_id' in result ? result.reply_id : undefined,
      });
    } catch (error) {
      if (!res.headersSent) throw error;
      // The HTTP status is already committed. Never serialize an exception.
      const details =
        error instanceof HttpException ? error.getResponse() : null;
      const code =
        details && typeof details === 'object' && 'code' in details
          ? details.code
          : undefined;
      const safeCode = isGeminiCode(code) ? code : 'UNAVAILABLE';
      Logger.warn(
        {
          requestId,
          code: safeCode,
          elapsedMs: Math.round(performance.now() - started),
        },
        GenieController.name,
      );
      write({
        type: 'error',
        request_id: requestId,
        retry_after_seconds:
          details &&
          typeof details === 'object' &&
          'retry_after_seconds' in details &&
          typeof details.retry_after_seconds === 'number'
            ? details.retry_after_seconds
            : undefined,
        diagnostics: diagnostics(
          details && typeof details === 'object' && 'usage' in details
            ? details.usage
            : undefined,
        ),
        code: safeCode,
      });
    }
    res.end();
  }
}
