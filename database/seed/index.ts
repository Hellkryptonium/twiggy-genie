import { getTableColumns, sql } from 'drizzle-orm';
import { connectDatabase, dishes, restaurants } from '../src/index.ts';
import { loadDataset } from './dataset.ts';

// Refresh the supplied fields on reseed without deleting rows or changing IDs.
function updatedColumns(table: typeof restaurants | typeof dishes) {
  return Object.fromEntries(
    Object.keys(getTableColumns(table))
      .filter((key) => key !== 'id')
      .map((key) => [key, sql`excluded.${sql.identifier(key)}`]),
  );
}

export async function seedCatalogue(db: ReturnType<typeof connectDatabase>) {
  const source = loadDataset();
  await db.transaction(async (tx) => {
    await tx
      .insert(restaurants)
      .values(source.restaurants)
      .onConflictDoUpdate({
        target: restaurants.id,
        set: updatedColumns(restaurants),
      });
    await tx
      .insert(dishes)
      .values(source.dishes)
      .onConflictDoUpdate({
        target: dishes.id,
        set: updatedColumns(dishes),
      });
  });
  console.log(
    `Seeded ${source.restaurants.length} restaurants and ${source.dishes.length} dishes. Validated ${source.intents.length} evaluation fixtures.`,
  );
}

if (import.meta.main) {
  const db = connectDatabase();
  try {
    await seedCatalogue(db);
  } finally {
    await db.$client.end();
  }
}
