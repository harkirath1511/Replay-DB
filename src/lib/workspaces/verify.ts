import { validateAuthorQuery } from './author-query';
import { openFixture } from './database';
import { generateFixture } from './fixture';
import { demoInput, WorkspaceError, type Workspace, type WorkspaceInput } from './model';
import { quoteIdentifier } from './schema';

export async function verifyWorkspace(input: WorkspaceInput, rows = generateFixture(input)): Promise<Workspace> {
  validateAuthorQuery(input);
  if (rows.children.length !== 2) {
    throw new WorkspaceError('This case has only one child. Select a case with two children of the same parent to reproduce the duplicate join.', 422);
  }

  let database: Awaited<ReturnType<typeof openFixture>>;
  try {
    database = await openFixture(input.schema, rows);
  } catch {
    throw new WorkspaceError('The generated database could not initialize. Check the table and column configuration, then try again.');
  }

  const expected = input.check === 'sum-parent-once' ? rows.parent.amount : 1;
  let actual: number;
  let singleChildActual: number;
  try {
    // A transaction gives the control the same data except for one child row.
    [actual, singleChildActual] = await database.transaction(async (tx) => {
      async function aggregate() {
        const result = await tx.query(input.query);
        const value = Object.values(result.rows[0] ?? {})[0];
        return value == null ? NaN : Number(value);
      }

      const doubled = await aggregate();
      const { child } = input.schema;
      await tx.query(`DELETE FROM ${quoteIdentifier(child.table)} WHERE ${quoteIdentifier(child.key)} = $1`, [rows.children[1].key]);
      return [doubled, await aggregate()];
    });
  } catch {
    throw new WorkspaceError('PostgreSQL could not run the failing query on the generated schema. Check the identifiers and query syntax.');
  } finally {
    await database.close();
  }

  if (actual !== expected * 2 || singleChildActual !== expected) {
    throw new WorkspaceError('The failing query did not double the expected result on this case and return the expected result with one child. Try another case or review the query filter.', 422);
  }

  return {
    version: 1,
    title: input.title,
    description: input.description,
    schema: input.schema,
    rows,
    query: input.query,
    check: { kind: input.check, expected },
    verification: { kind: 'generated', actual, singleChildActual },
  };
}

let demo: Promise<Workspace> | undefined;

export function loadDemoWorkspace() {
  // Fixed fictional keys keep the built-in demonstration identical on every visit.
  demo ??= verifyWorkspace(demoInput, generateFixture(demoInput, { key: 301, amount: 1_000 })).catch((error) => {
    demo = undefined;
    throw error;
  });
  return demo;
}
