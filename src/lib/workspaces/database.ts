import { PGlite } from '@electric-sql/pglite';
import type { Fixture, WorkspaceSchema } from './model';
import { fixtureDdl, quoteIdentifier } from './schema';

export async function openFixture(schema: WorkspaceSchema, fixture: Fixture) {
  const database = await PGlite.create({ onStdout: () => true, onStderr: () => true });
  try {
    await database.exec(fixtureDdl(schema));
    await database.query(`INSERT INTO ${quoteIdentifier(schema.parent.table)} VALUES ($1, $2)`, [fixture.parent.key, fixture.parent.amount]);
    for (const row of fixture.children) {
      const params = [row.key, row.foreignKey, ...(schema.child.status ? [row.status ?? null] : [])];
      const placeholders = params.map((_, index) => `$${index + 1}`).join(', ');
      await database.query(`INSERT INTO ${quoteIdentifier(schema.child.table)} VALUES (${placeholders})`, params);
    }
    return database;
  } catch (error) {
    await database.close();
    throw error;
  }
}
