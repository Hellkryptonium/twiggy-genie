import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import type { Request } from 'express';
import { z } from 'zod';
import { parseInput } from '../identity/profile.js';
import { GenieService } from './genie.service.js';

const chat = z.strictObject({
  message: z.string().trim().min(1).max(1000),
  reply_to: z.uuid().optional(),
});

@Controller('genie')
export class GenieController {
  constructor(@Inject(GenieService) private readonly genie: GenieService) {}

  @Get('history')
  history(@Req() req: Request) {
    return this.genie.history(req);
  }

  @Post('chat')
  @HttpCode(200)
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  chat(@Req() req: Request, @Body() body: unknown) {
    return this.genie.chat(req, parseInput(chat, body));
  }
}
