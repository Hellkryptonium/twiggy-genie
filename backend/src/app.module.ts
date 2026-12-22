import { Module } from '@nestjs/common';
import { HealthModule } from './modules/health/health.module.js';
import { ThrottlerModule } from '@nestjs/throttler';
import { Database } from './database/database.service.js';
import { IdentityController } from './modules/identity/identity.controller.js';
import { IdentityService } from './modules/identity/identity.service.js';
import { CatalogueService } from './modules/catalogue/catalogue.service.js';
import { CatalogueController } from './modules/catalogue/catalogue.controller.js';
import { McpController } from './modules/mcp/mcp.controller.js';

@Module({
  imports: [
    HealthModule,
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 120 }]),
  ],
  providers: [Database, IdentityService, CatalogueService],
  controllers: [IdentityController, CatalogueController, McpController],
})
export class AppModule {}
