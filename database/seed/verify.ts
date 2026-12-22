import assert from 'node:assert/strict';
import { connectDatabase, dishes, restaurants } from '../src/index.ts';
import { loadDataset } from './dataset.ts';

function compareRows<T extends { id: string }>(actual: T[], expected: T[]) {
  assert.equal(actual.length, expected.length);
  const byId = new Map(actual.map((row) => [row.id, row]));
  for (const row of expected) assert.deepEqual(byId.get(row.id), row);
}

export async function verifyCatalogue(db: ReturnType<typeof connectDatabase>) {
  const source = loadDataset();
  compareRows(await db.select().from(restaurants), source.restaurants);
  compareRows(await db.select().from(dishes), source.dishes);
  console.log('Every restaurant and dish matches the v1 dataset.');
}

if (import.meta.main) {
  const db = connectDatabase();
  try {
    await verifyCatalogue(db);
  } finally {
    await db.$client.end();
  }
}
