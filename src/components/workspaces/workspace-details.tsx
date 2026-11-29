import type { Workspace } from '@/lib/workspaces/model';
import { fixtureDdl } from '@/lib/workspaces/schema';
import type { Snapshot, TransactionWorkspace } from '@/lib/workspaces/transaction-model';

export function DataTable({ title, columns, rows }: {
  title: string;
  columns: string[];
  rows: (string | number | boolean | null | undefined)[][];
}) {
  return (
    <div className="workspace-table-wrap" tabIndex={0} role="region" aria-label={title}>
      <table className="workspace-table">
        <caption>{title}</caption>
        <thead><tr>{columns.map((column, index) => <th key={index} scope="col">{column}</th>)}</tr></thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index}>{row.map((value, index) => <td key={index}>{value == null ? <em>NULL</em> : String(value)}</td>)}</tr>
          ))}
          {rows.length === 0 && <tr><td colSpan={columns.length}>No rows returned.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

export function TransactionCheck({ workspace }: { workspace: TransactionWorkspace }) {
  const proof = workspace.verification;
  if (proof.kind === 'transaction-replay') {
    return <p className="workspace-note">The before and after snapshots represent captured changes on fictional rows. Bug status is unverified.</p>;
  }
  const format = (value: number) => `₹${value.toLocaleString('en-IN')}`;
  return (
    <div className="workspace-stack">
      <p className="workspace-note">Count each eligible captured order once, even when it has several attempts.</p>
      <dl className="workspace-metrics">
        <div><dt>Expected</dt><dd>{format(proof.expected)}</dd></div>
        <div className="workspace-mismatch"><dt>Stored after the batch</dt><dd>{format(proof.actual)}</dd></div>
      </dl>
      <p className="workspace-note">The same batch join returned {format(proof.expected)} before the retry. The corrected query returns {format(proof.corrected)} after it.</p>
    </div>
  );
}

export function TransactionDetails({ workspace, snapshot }: { workspace: TransactionWorkspace; snapshot?: Snapshot }) {
  return (
    <div className="workspace-stack">
      <h3>Tables and relationships</h3>
      {workspace.relationships.length > 0 ? (
        <ul className="workspace-relationships">
          {workspace.relationships.map(({ left, right, kind }, index) => (
            <li key={index}>
              <code>{left.table}.{left.column} = {right.table}.{right.column}</code>
              <span>{kind === 'foreign-key' ? 'Declared foreign key' : 'Captured SQL join'}</span>
            </li>
          ))}
        </ul>
      ) : <p className="workspace-note">No relationships were captured for these tables.</p>}
      {workspace.tables.map((table) => (
        <details className="workspace-disclosure" key={table.name}>
          <summary><code>{table.name}</code>{snapshot && ` · ${table[snapshot].length} ${table[snapshot].length === 1 ? 'row' : 'rows'}`}</summary>
          <div className="workspace-stack">
            <p className="workspace-note"><code>{table.columns.map(({ name, type }) => `${name} ${type}`).join(', ')}</code></p>
            {(snapshot ? [snapshot] : ['before', 'after'] satisfies Snapshot[]).map((phase) => (
              <DataTable key={phase} title={`${table.name} ${phase} transaction`} columns={table.columns.map(({ name }) => name)} rows={table[phase]} />
            ))}
          </div>
        </details>
      ))}
      <details className="workspace-disclosure">
        <summary>Captured changes ({workspace.changes.length})</summary>
        <div className="workspace-stack">
          {workspace.changes.map((change, index) => {
            const columns = workspace.tables.find((table) => table.name === change.table)!.columns.map(({ name }) => name);
            const rows = [];
            if (change.before) rows.push(['Before', ...change.before]);
            if (change.after) rows.push(['After', ...change.after]);
            return <DataTable key={index} title={`${index + 1}. ${change.operation} ${change.table}`} columns={['Snapshot', ...columns]} rows={rows} />;
          })}
        </div>
      </details>
      {workspace.limitations.map((limitation) => <p className="workspace-note" key={limitation}>{limitation}</p>)}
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
