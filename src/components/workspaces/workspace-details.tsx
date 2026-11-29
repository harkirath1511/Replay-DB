import type { Workspace } from '@/lib/workspaces/model';
import { fixtureDdl } from '@/lib/workspaces/schema';

export function DataTable({ title, columns, rows }: {
  title: string;
  columns: string[];
  rows: (string | number | null | undefined)[][];
}) {
  return (
    <div className="workspace-table-wrap" tabIndex={0} role="region" aria-label={title}>
      <table className="workspace-table">
        <caption>{title}</caption>
        <thead><tr>{columns.map((column, index) => <th key={index} scope="col">{column}</th>)}</tr></thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index}>{row.map((value, index) => <td key={index}>{value ?? <em>NULL</em>}</td>)}</tr>
          ))}
          {rows.length === 0 && <tr><td colSpan={columns.length}>No rows returned.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

export function WorkspaceDetails({ workspace }: { workspace: Workspace }) {
  const { schema: { parent, child }, rows } = workspace;
  return (
    <div className="workspace-stack">
      <p className="workspace-note">
        <code>{child.table}.{child.foreignKey}</code> references <code>{parent.table}.{parent.key}</code>.
      </p>
      <DataTable title={parent.table} columns={[parent.key, parent.amount]} rows={[[rows.parent.key, rows.parent.amount]]} />
      <DataTable title={child.table} columns={[child.key, child.foreignKey, ...(child.status ? [child.status] : [])]}
        rows={rows.children.map((row) => [row.key, row.foreignKey, ...(child.status ? [row.status] : [])])} />
      <details className="workspace-disclosure">
        <summary>Schema SQL</summary>
        <pre>{fixtureDdl(workspace.schema)}</pre>
      </details>
    </div>
  );
}

export function ReproductionCheck({ workspace, isDemo = false }: { workspace: Workspace; isDemo?: boolean }) {
  const format = (value: number) => `${isDemo ? '₹' : ''}${value.toLocaleString('en-IN')}`;
  return (
    <div className="workspace-stack">
      <p className="workspace-note">{workspace.check.kind === 'sum-parent-once'
        ? 'Return the sum of the parent amount counted once.'
        : 'Count the parent row once.'}</p>
      <dl className="workspace-metrics">
        <div><dt>Expected</dt><dd>{format(workspace.check.expected)}</dd></div>
        <div className="workspace-mismatch"><dt>Reproduced result</dt><dd>{format(workspace.verification.actual)}</dd></div>
      </dl>
      <p className="workspace-note">Reproduced on generated data. With one child, the same query returned {format(workspace.verification.singleChildActual)}.</p>
    </div>
  );
}
