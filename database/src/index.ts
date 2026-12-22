import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from './schema.ts';

export * from './schema.ts';

export function connectDatabase(url = process.env.DATABASE_URL) {
  if (!url) throw new Error('Set DATABASE_URL in the environment or root .env');
  return drizzle(url, { schema });
}
