import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Post,
  Put,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { IdentityService, profileTag } from './identity.service.js';
import { evalProfile, parseInput, webProfile } from './profile.js';

@Controller()
export class IdentityController {
  constructor(
    @Inject(IdentityService) private readonly identity: IdentityService,
  ) {}

  @Get('profile')
  @Header('Cache-Control', 'no-store')
  async profile(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const profile = await this.identity.profile(req);
    res.setHeader('ETag', profileTag(profile));
    return profile;
  }

  @Put('profile')
  async save(@Req() req: Request, @Body() body: unknown) {
    return this.identity.saveProfile(
      await this.identity.webUser(req),
      parseInput(webProfile, body),
      req.headers['if-none-match'] === '*',
      req.headers['if-match'],
    );
  }

  @Post('profile/token')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async token(@Req() req: Request) {
    return this.identity.rotateToken(await this.identity.webUser(req));
  }

  @Post('eval/token')
  @UseGuards(ThrottlerGuard)
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  evaluation(@Body() body: unknown) {
    return this.identity.createEvaluation(parseInput(evalProfile, body));
  }
}
