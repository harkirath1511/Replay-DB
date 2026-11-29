'use client';

import { Play, RotateCcw } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { BrowserWorkspaceSession } from '@/lib/workspaces/browser-session';
import { SQL_LIMIT } from '@/lib/workspaces/model';
import type { PublishedWorkspace, Snapshot } from '@/lib/workspaces/transaction-model';
import type { QueryResult } from '@/lib/workspaces/viewer-query';
import { DataTable, ReproductionCheck, TransactionCheck, TransactionDetails, WorkspaceDetails } from './workspace-details';

export function WorkspaceViewer({ workspace }: { workspace: PublishedWorkspace }) {
  const [sql, setSql] = useState(workspace.query);
  const [snapshot, setSnapshot] = useState<Snapshot>('after');
  const [result, setResult] = useState<QueryResult>();
  const [error, setError] = useState('');
  const [activity, setActivity] = useState('');
  const session = useRef<BrowserWorkspaceSession | null>(null);
  const checked = workspace.verification.kind !== 'transaction-replay';
  const correctedQuery = workspace.version === 2 ? workspace.correctedQuery : undefined;

  useEffect(() => () => {
    session.current?.close();
    session.current = null;
  }, []);

  function edit(query: string) {
    setSql(query);
    setResult(undefined);
    setError('');
  }

  async function run(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setResult(undefined);
    let current = session.current;
    try {
      if (!current || current.closed) {
        setActivity('Starting the browser database…');
        current = new BrowserWorkspaceSession();
        session.current = current;
        await current.open(workspace, snapshot);
      }
      if (session.current !== current) return;
      setActivity('Running SQL…');
      const next = await current.run(sql);
      if (session.current === current) setResult(next);
    } catch (error) {
      if (session.current === current) setError(error instanceof Error ? error.message : 'Could not run the query.');
    } finally {
      if (session.current === current) setActivity('');
    }
  }

  function switchSnapshot(next: Snapshot, nextSql = sql) {
    session.current?.close();
    session.current = null;
    setSnapshot(next);
    edit(nextSql);
    setActivity('');
  }

  return (
    <main className="shell page-container workspace-page">
      <header className="workspace-intro">
        <p className="eyebrow">{checked ? 'Verified reproduction' : 'Transaction replay'}</p>
        <h1>{workspace.title}</h1>
        <p className="page-subtitle">{workspace.description}</p>
      </header>
      <div className="workspace-layout">
        <section className="workspace-panel" aria-labelledby="query-heading">
          <h2 id="query-heading">Query editor</h2>
          <p className="workspace-note" id="editor-help">SQL runs in this browser. Your edits stay in this session.</p>
          <noscript><p className="workspace-note">Enable JavaScript to run SQL in this browser.</p></noscript>
          {workspace.version === 2 && (
            <fieldset className="workspace-snapshot">
              <legend>Database snapshot</legend>
              {(['before', 'after'] satisfies Snapshot[]).map((phase) => (
                <label key={phase}>
                  <input type="radio" name="snapshot" value={phase} checked={snapshot === phase} onChange={() => switchSnapshot(phase)} />
                  {phase === 'before' ? 'Before transaction' : 'After transaction'}
                </label>
              ))}
            </fieldset>
          )}
          <form method="post" className="workspace-stack" aria-labelledby="query-heading" onSubmit={run}>
            <div className="workspace-field">
              <label htmlFor="viewer-sql">SQL query</label>
              <textarea id="viewer-sql" className="workspace-sql" rows={8} spellCheck={false} autoCapitalize="none"
                autoCorrect="off" maxLength={SQL_LIMIT} value={sql} onChange={(event) => edit(event.target.value)}
                readOnly={Boolean(activity)} aria-describedby="editor-help" required />
            </div>
            <div className="workspace-actions">
              <button type="submit" className="button orange" disabled={Boolean(activity)}><Play size={15} aria-hidden="true" /> Run Query</button>
              <button type="button" className="button outline" onClick={() => switchSnapshot('after', workspace.query)}><RotateCcw size={15} aria-hidden="true" /> Reset</button>
              {correctedQuery && <button type="button" className="button subtle" onClick={() => edit(correctedQuery)} disabled={Boolean(activity)}>Load corrected SQL</button>}
            </div>
          </form>
          {error && <p className="workspace-feedback workspace-error" role="alert">{error}</p>}
          <div role="status" className="workspace-status">
            {activity || (result && (checked
              ? (result.matches ? 'Check passed. The query returned the expected result.' : 'Check failed. The query did not return the expected result.')
              : `Query returned ${result.rows.length}${result.truncated ? '+' : ''} ${result.rows.length === 1 ? 'row' : 'rows'}.`))}
          </div>
          {result && (result.columns.length > 0
            ? <DataTable title="Query result" columns={result.columns} rows={result.rows} />
            : <p className="workspace-note">This query returned no columns.</p>)}
          {result?.truncated && <p className="workspace-note">Showing the first 50 rows.</p>}
        </section>
        <aside className="workspace-stack">
          <section className="workspace-panel" aria-labelledby="check-heading">
            <h2 id="check-heading">{checked ? 'Reproduction check' : 'Replay evidence'}</h2>
            {workspace.version === 1 ? <ReproductionCheck workspace={workspace} /> : <TransactionCheck workspace={workspace} />}
          </section>
          <section className="workspace-panel" aria-labelledby="tables-heading">
            <h2 id="tables-heading">{workspace.version === 1 ? 'Generated tables' : 'Transaction context'}</h2>
            {workspace.version === 1 ? <WorkspaceDetails workspace={workspace} /> : <TransactionDetails workspace={workspace} snapshot={snapshot} />}
          </section>
        </aside>
      </div>
    </main>
  );
}
