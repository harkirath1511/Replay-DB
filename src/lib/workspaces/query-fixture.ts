import type { Fixture, WorkspaceSchema } from './model';
import type { PublishedWorkspace, Snapshot, TransactionTable } from './transaction-model';

export type QueryFixture =
  | { kind: 'aggregate'; schema: WorkspaceSchema; rows: Fixture; expected: number }
  | { kind: 'transaction'; tables: TransactionTable[]; snapshot: Snapshot; expected?: number };

export function workspaceQueryFixture(workspace: PublishedWorkspace, snapshot: Snapshot = 'after'): QueryFixture {
  return workspace.version === 1
    ? { kind: 'aggregate', schema: workspace.schema, rows: workspace.rows, expected: workspace.check.expected }
    : {
      kind: 'transaction', tables: workspace.tables, snapshot,
      expected: workspace.verification.kind === 'verified-demo-join' ? workspace.verification.expected : undefined,
    };
}
