import {
  type ArgumentsHost,
  Catch,
  HttpException,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { randomUUID } from 'node:crypto';
import { DrizzleQueryError } from 'drizzle-orm';
import type { Request, Response } from 'express';

// Keep route parameters, query strings, request bodies and exception text out of the log.
export function observeApi(req: Request, res: Response) {
  const requestId = randomUUID();
  const started = performance.now();
  res.setHeader('X-Request-Id', requestId);
  res.once('close', () => {
    const status = res.statusCode;
    if (!res.writableEnded) {
      // Closing a tracker or a page normally drops its reads. Chat handles cancellation itself.
      if (req.method === 'GET' || req.path === '/api/genie/chat') return;
    } else if (status < 400 || (status === 404 && req.path === '/api/profile'))
      return;
    const route =
      req.route?.path ??
      (req.path.startsWith('/api/auth/') ? '/api/auth' : '/api');
    Logger.warn(
      {
        requestId,
        operation: req.method + ' ' + route,
        code: !res.writableEnded
          ? 'CLIENT_DISCONNECTED'
          : (res.locals.failureCode ?? 'HTTP_' + status),
        status: res.headersSent ? status : undefined,
        elapsedMs: Math.round(performance.now() - started),
      },
      'WebApi',
    );
  });
}

// A database error can include SQL and bound values. Never log the original exception.
@Catch()
export class ApiErrors extends BaseExceptionFilter {
  catch(error: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    if (error instanceof HttpException || !res.hasHeader('X-Request-Id'))
      return super.catch(error, host);
    res.locals.failureCode =
      error instanceof DrizzleQueryError
        ? 'DATABASE_ERROR'
        : 'UNEXPECTED_ERROR';
    super.catch(new InternalServerErrorException(), host);
  }
}
