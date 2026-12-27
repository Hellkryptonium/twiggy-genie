import {
  ConflictException,
  Controller,
  HttpCode,
  Inject,
  Post,
  Req,
  Body,
  Get,
  Param,
  Sse,
} from '@nestjs/common';
import type { Request } from 'express';
import {
  catchError,
  concat,
  EMPTY,
  exhaustMap,
  interval,
  map,
  of,
  takeWhile,
} from 'rxjs';
import { IdentityService } from '../identity/identity.service.js';
import { parseInput } from '../identity/profile.js';
import { noInput, placeInput, orderInput } from './contracts.js';
import { OrdersService } from './orders.service.js';

@Controller('orders')
export class OrdersController {
  constructor(
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(OrdersService) private readonly orders: OrdersService,
  ) {}

  @Post('preview')
  @HttpCode(200)
  async preview(@Req() req: Request, @Body() body: unknown) {
    parseInput(noInput, body ?? {});
    return this.orders.preview((await this.identity.profile(req)).id);
  }

  @Post()
  @HttpCode(200)
  async place(@Req() req: Request, @Body() body: unknown) {
    return this.orders.place(
      (await this.identity.profile(req)).id,
      parseInput(placeInput, body),
    );
  }

  @Get()
  async recent(@Req() req: Request) {
    const { id } = await this.identity.profile(req);
    const expected = req.get('X-Profile-Id');
    if (expected !== undefined && expected !== id)
      throw new ConflictException('Active profile changed');
    return this.orders.recent(id);
  }

  @Get(':order_id')
  async track(@Req() req: Request, @Param() params: unknown) {
    return this.orders.track(
      (await this.identity.profile(req)).id,
      parseInput(orderInput, params).order_id,
    );
  }

  @Sse(':order_id/events')
  async events(@Req() req: Request, @Param() params: unknown) {
    // Fail unauthorized or foreign requests before committing SSE headers.
    // A reconnect always starts with a fresh snapshot, even with Last-Event-ID.
    const first = await this.track(req, params);
    const updates = interval(5000).pipe(
      exhaustMap(() => this.track(req, params)),
      // End the stream on session expiry or a failed read. EventSource
      // reconnects through the same authentication and ownership checks.
      catchError(() => EMPTY),
    );
    let previous: string | undefined;
    return concat(of(first), updates).pipe(
      takeWhile(
        ({ status }) => status !== 'DELIVERED' && status !== 'CANCELLED',
        true,
      ),
      map(({ order_id, status }) => {
        if (status === previous) return { comment: 'keep-alive' };
        previous = status;
        return { data: { order_id, status } };
      }),
    );
  }

  @Post(':order_id/cancel')
  @HttpCode(200)
  async cancel(@Req() req: Request, @Param() params: unknown) {
    return this.orders.cancel(
      (await this.identity.profile(req)).id,
      parseInput(orderInput, params).order_id,
    );
  }
}
