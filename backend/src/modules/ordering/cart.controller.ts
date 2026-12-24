import {
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import { IdentityService } from '../identity/identity.service.js';
import { parseInput } from '../identity/profile.js';
import { CartService } from './cart.service.js';
import { addInput, updateInput, removeInput } from './contracts.js';

@Controller('cart')
export class CartController {
  constructor(
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(CartService) private readonly cart: CartService,
  ) {}

  @Get()
  async view(@Req() req: Request) {
    const { id } = await this.identity.profile(req);
    // A different tab can change the cookie before this page refreshes its session.
    const expected = req.get('X-Profile-Id');
    if (expected !== undefined && expected !== id)
      throw new ConflictException('Active profile changed');
    return this.cart.view(id);
  }

  @Post('items')
  @HttpCode(200)
  async add(@Req() req: Request, @Body() body: unknown) {
    return this.cart.edit((await this.identity.profile(req)).id, {
      action: 'add',
      ...parseInput(addInput, body),
    });
  }

  @Patch('items/:id')
  async update(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.cart.edit((await this.identity.profile(req)).id, {
      action: 'update',
      ...parseInput(removeInput, { dish_id: id }),
      ...parseInput(updateInput.omit({ dish_id: true }), body),
    });
  }

  @Delete('items/:id')
  async remove(@Req() req: Request, @Param('id') id: string) {
    return this.cart.edit((await this.identity.profile(req)).id, {
      action: 'remove',
      ...parseInput(removeInput, { dish_id: id }),
    });
  }
}
