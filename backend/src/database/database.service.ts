import { Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { connectDatabase } from '@twiggy/database';

@Injectable()
export class Database implements OnApplicationShutdown {
  readonly db = connectDatabase();

  async onApplicationShutdown() {
    await this.db.$client.end();
  }
}
