import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { connectDatabase, dishes, restaurants } from '../src/index.ts';
import { seedCatalogue } from './index.ts';
import { verifyCatalogue } from './verify.ts';

export function stagingTarget(config: string) {
  const { STAGING_HOST: host, STAGING_DATABASE_URL: value } = parseEnv(config);
  // Never include the supplied URL in errors, even if it cannot be parsed.
  const url = URL.parse(value ?? '');
  if (
    !url ||
    !host ||
    url.hostname !== host ||
    !/^ep-[a-z0-9-]+\.[a-z0-9.-]+\.neon\.tech$/.test(host) ||
    host.split('.')[0].endsWith('-pooler') ||
    !['postgres:', 'postgresql:'].includes(url.protocol) ||
    !url.username ||
    !url.password ||
    url.pathname.length < 2 ||
    (url.port && url.port !== '5432') ||
    !['require', 'verify-full'].includes(
      url.searchParams.get('sslmode') ?? '',
    ) ||
    [...url.searchParams.keys()].some(
      (key) => !['sslmode', 'channel_binding'].includes(key),
    ) ||
    url.searchParams.getAll('sslmode').length !== 1
  ) {
    throw new Error(
      'Set STAGING_HOST and its matching direct Neon URL with TLS in .env.staging',
    );
  }
  return { host, value };
}

export async function runStaging(
  db: ReturnType<typeof connectDatabase>,
  action: string,
) {
  if (!['setup', 'migrate', 'verify'].includes(action))
    throw new Error('Expected setup, migrate or verify');
  if (action !== 'verify') {
    await migrate(db, {
      migrationsFolder: fileURLToPath(
        new URL('../migrations/', import.meta.url),
      ),
    });
    console.log('Applied pending migrations.');
    if (action === 'setup') {
      const existing =
        (await db.$count(restaurants)) + (await db.$count(dishes));
      if (existing === 0) await seedCatalogue(db);
      else console.log('Existing catalogue found. Skipping seed.');
    }
  }
  if (action !== 'migrate') await verifyCatalogue(db);
}

if (import.meta.main) {
  const file = new URL('../../.env.staging', import.meta.url);
  const { host, value } = stagingTarget(readFileSync(file, 'utf8'));
  console.log(`Staging ${process.argv[2]} on ${host}`);
  const db = connectDatabase(value);
  try {
    await runStaging(db, process.argv[2]);
  } finally {
    await db.$client.end();
  }
}
