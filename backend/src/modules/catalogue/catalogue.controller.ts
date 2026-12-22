import {
  Controller,
  Get,
  Inject,
  Param,
  Query,
  Req,
  Header,
} from '@nestjs/common';
import type { Request } from 'express';
import { IdentityService } from '../identity/identity.service.js';
import { parseInput } from '../identity/profile.js';
import { CatalogueService } from './catalogue.service.js';
import { menuInput, queryFields, searchInput } from './contracts.js';

@Controller('restaurants')
export class CatalogueController {
  constructor(
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(CatalogueService) private readonly catalogue: CatalogueService,
  ) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  async search(@Req() req: Request, @Query() query: Record<string, unknown>) {
    return this.catalogue.search(
      await this.identity.profile(req),
      parseInput(searchInput, queryFields(query)),
    );
  }

  @Get(':id/menu')
  @Header('Cache-Control', 'private, no-store')
  async menu(
    @Req() req: Request,
    @Param('id') id: string,
    @Query() query: Record<string, unknown>,
  ) {
    const input = { ...queryFields(query), restaurant_id: id };
    return this.catalogue.menu(
      await this.identity.profile(req),
      parseInput(menuInput, input),
    );
  }
}
