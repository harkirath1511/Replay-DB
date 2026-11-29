import { identifier, type WorkspaceSchema } from './model';

export function quoteIdentifier(name: string) {
  return `"${identifier.parse(name)}"`;
}

export function fixtureDdl(schema: WorkspaceSchema) {
  const { parent, child } = schema;
  const q = quoteIdentifier;
  const statusColumn = child.status ? `,\n  ${q(child.status)} text` : '';
  return `CREATE TABLE ${q(parent.table)} (\n  ${q(parent.key)} integer PRIMARY KEY,\n  ${q(parent.amount)} numeric NOT NULL\n);\n\nCREATE TABLE ${q(child.table)} (\n  ${q(child.key)} integer PRIMARY KEY,\n  ${q(child.foreignKey)} integer NOT NULL REFERENCES ${q(parent.table)} (${q(parent.key)})${statusColumn}\n);`;
}
