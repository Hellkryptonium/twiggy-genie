import {
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  Inject,
  Logger,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { IdentityService } from '../identity/identity.service.js';
import { parseInput } from '../identity/profile.js';
import {
  createGroup,
  groupAction,
  joinGroup,
  SharedOrdersService,
} from './shared-orders.service.js';

@Controller('shared-orders')
export class SharedOrdersController {
  constructor(
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(SharedOrdersService) private readonly groups: SharedOrdersService,
  ) {}

  private async shopper(req: Request) {
    const { profile, sessionId } = await this.identity.webContext(req);
    const expected = req.get('X-Profile-Id');
    if (expected !== undefined && expected !== profile.id)
      throw new ConflictException('Active profile changed');
    return { id: profile.id, sessionId };
  }

  @Post()
  @HttpCode(200)
  async create(@Req() req: Request, @Body() body: unknown) {
    return this.groups.create(
      await this.shopper(req),
      parseInput(createGroup, body),
    );
  }

  @Post('join')
  @HttpCode(200)
  async join(@Req() req: Request, @Body() body: unknown) {
    return this.groups.join(
      await this.shopper(req),
      parseInput(joinGroup, body).invite,
    );
  }

  @Get(':id')
  async view(@Req() req: Request, @Param('id') id: string) {
    return this.groups.run(await this.shopper(req), parseInput(z.uuid(), id));
  }

  @Post(':id')
  @HttpCode(200)
  async change(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const result = await this.groups.run(
      await this.shopper(req),
      parseInput(z.uuid(), id),
      parseInput(groupAction, body),
    );
    if (result.status === 'PLACED')
      Logger.log(
        { requestId: req.res?.get('X-Request-Id'), code: 'GROUP_ORDER_PLACED' },
        SharedOrdersController.name,
      );
    return result;
  }
}
