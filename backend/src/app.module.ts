import { Module } from '@nestjs/common';
import { HealthModule } from './modules/health/health.module.js';
import { ThrottlerModule } from '@nestjs/throttler';
import { Database } from './database/database.service.js';
import { IdentityController } from './modules/identity/identity.controller.js';
import { IdentityService } from './modules/identity/identity.service.js';
import { CatalogueService } from './modules/catalogue/catalogue.service.js';
import { CatalogueController } from './modules/catalogue/catalogue.controller.js';
import { McpController } from './modules/mcp/mcp.controller.js';
import { CartController } from './modules/ordering/cart.controller.js';
import { CartService } from './modules/ordering/cart.service.js';
import { OrdersController } from './modules/ordering/orders.controller.js';
import { OrdersService } from './modules/ordering/orders.service.js';

@Module({
  imports: [
    HealthModule,
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 120 }]),
  ],
  providers: [
    Database,
    IdentityService,
    CatalogueService,
    CartService,
    OrdersService,
  ],
  controllers: [
    IdentityController,
    CatalogueController,
    CartController,
    OrdersController,
    McpController,
  ],
})
export class AppModule {}
