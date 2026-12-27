import { Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import { connectDatabase } from '@twiggy/database';

@Injectable()
export class Database implements OnApplicationShutdown {
  // Bound the wait for a connection before the browser's 12-second read timeout.
  readonly db = connectDatabase(process.env.DATABASE_URL, 8000);

  constructor() {
    this.db.$client.on('error', () => {
      Logger.error({ code: 'IDLE_DATABASE_CONNECTION_LOST' }, Database.name);
    });
  }

  async onApplicationShutdown() {
    await this.db.$client.end();
  }
}
