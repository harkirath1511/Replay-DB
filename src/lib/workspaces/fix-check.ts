import type { Fixture, Workspace } from './model';
import { workspaceQueryFixture, type QueryFixture } from './query-fixture';
import { settlementFixture } from './settlement-fixture';
import type { TransactionColumn, TransactionTable, VerifiedWorkspace } from './transaction-model';
import type { QueryResult } from './viewer-query';

export function aggregateTables({ schema, rows }: Workspace, fixtures = [rows]): TransactionTable[] {
  const parents = fixtures.map(({ parent }) => [parent.key, parent.amount]);
  const children = fixtures.flatMap(({ children }) => children.map((row) => [
    row.key, row.foreignKey, ...(schema.child.status ? [row.status ?? null] : []),
  ]));
  const childColumns: TransactionColumn[] = [
    { name: schema.child.key, type: 'integer' }, { name: schema.child.foreignKey, type: 'integer' },
  ];
  if (schema.child.status) childColumns.push({ name: schema.child.status, type: 'text' });
  return [
    { name: schema.parent.table, columns: [{ name: schema.parent.key, type: 'integer' }, { name: schema.parent.amount, type: 'numeric' }], before: parents, after: parents },
    { name: schema.child.table, columns: childColumns, before: children, after: children },
  ];
}

function variedFixture(workspace: VerifiedWorkspace): QueryFixture {
  if (workspace.version === 2) {
    const amount = workspace.verification.expected === 3_478 ? 2_231 : 1_739;
    const { tables, expected } = settlementFixture(amount, true);
    const names = new Set(tables.map(({ name }) => name));
    return { kind: 'transaction', tables: [...tables, ...workspace.tables.filter(({ name }) => !names.has(name))], snapshot: 'after', expected };
  }

  // The second parent has one qualifying child. Both parents have equal
  // amounts so SUM(DISTINCT amount) also fails this variation.
  const amount = workspace.check.expected === 3_478 ? 2_231 : 1_739;
  const source = workspace.rows;
  const parent = { key: source.parent.key + 20, amount };
  const second: Fixture = {
    parent, children: [{ ...source.children[0], key: parent.key + 1, foreignKey: parent.key }],
  };
  const tables = aggregateTables(workspace, [{ ...source, parent: { ...source.parent, amount } }, second]);
  return { kind: 'transaction', tables, snapshot: 'after', expected: workspace.check.kind === 'sum-parent-once' ? 2 * amount : 2 };
}

export type FixCheck = {
  label: string;
  expected: number;
  result?: QueryResult;
  error?: string;
};

export async function testWorkspaceFix(
  workspace: VerifiedWorkspace,
  sql: string,
  run: (fixture: QueryFixture, sql: string) => Promise<QueryResult>,
): Promise<FixCheck[]> {
  const checks: FixCheck[] = [];
  for (const [label, fixture] of [
    ['Original fixture', workspaceQueryFixture(workspace)], ['Different values', variedFixture(workspace)],
  ] as const) {
    const expected = fixture.expected!;
    try {
      checks.push({ label, expected, result: await run(fixture, sql) });
    } catch (error) {
      checks.push({ label, expected, error: error instanceof Error ? error.message : 'The SQL sandbox could not complete the check.' });
    }
  }
  return checks;
}
