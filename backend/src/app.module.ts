import { Module } from '@nestjs/common';
import { HealthModule } from './modules/health/health.module.js';
import { GeminiService } from './modules/genie/gemini.js';
import { GenieTools } from './modules/genie/genie-tools.js';
import { GenieController } from './modules/genie/genie.controller.js';
import { GenieService } from './modules/genie/genie.service.js';
import { Conversation } from './modules/genie/conversation.js';
import { OrderMemory } from './modules/genie/usual.js';
import { MealClock } from './modules/genie/meal-time.js';
import { WeatherService } from './modules/genie/weather.js';
import { McpServerFactory } from './modules/mcp/mcp-server.factory.js';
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
import { SharedOrdersController } from './modules/ordering/shared-orders.controller.js';
import { SharedOrdersService } from './modules/ordering/shared-orders.service.js';

@Module({
  imports: [
    HealthModule,
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 120 }]),
  ],
  providers: [
    GeminiService,
    GenieTools,
    GenieService,
    Conversation,
    OrderMemory,
    MealClock,
    WeatherService,
    McpServerFactory,
    Database,
    IdentityService,
    CatalogueService,
    CartService,
    OrdersService,
    SharedOrdersService,
  ],
  controllers: [
    GenieController,
    IdentityController,
    CatalogueController,
    CartController,
    OrdersController,
    SharedOrdersController,
    McpController,
  ],
})
export class AppModule {}
