import { PGlite } from '@electric-sql/pglite';
import { identifier, type Fixture, type WorkspaceSchema } from './model';

export function quoteIdentifier(name: string) {
  return `"${identifier.parse(name)}"`;
}

export function fixtureDdl(schema: WorkspaceSchema) {
  const { parent, child } = schema;
  const q = quoteIdentifier;
  const statusColumn = child.status ? `,\n  ${q(child.status)} text` : '';
  return `CREATE TABLE ${q(parent.table)} (\n  ${q(parent.key)} integer PRIMARY KEY,\n  ${q(parent.amount)} numeric NOT NULL\n);\n\nCREATE TABLE ${q(child.table)} (\n  ${q(child.key)} integer PRIMARY KEY,\n  ${q(child.foreignKey)} integer NOT NULL REFERENCES ${q(parent.table)} (${q(parent.key)})${statusColumn}\n);`;
}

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
