'use client';

import { Play, RotateCcw } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { BrowserWorkspaceSession } from '@/lib/workspaces/browser-session';
import { SQL_LIMIT, type Workspace } from '@/lib/workspaces/model';
import type { QueryResult } from '@/lib/workspaces/viewer-query';
import { DataTable, ReproductionCheck, WorkspaceDetails } from './workspace-details';

export function WorkspaceViewer({ workspace, demoFix }: { workspace: Workspace; demoFix?: string }) {
  const [sql, setSql] = useState(workspace.query);
  const [result, setResult] = useState<QueryResult>();
  const [error, setError] = useState('');
  const [activity, setActivity] = useState('');
  const session = useRef<BrowserWorkspaceSession | null>(null);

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
        await current.open(workspace);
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

  function reset() {
    session.current?.close();
    session.current = null;
    edit(workspace.query);
    setActivity('');
  }

  return (
    <main className="shell page-container workspace-page">
      <header className="workspace-intro">
        <p className="eyebrow">{demoFix ? 'Public demo' : 'Shared workspace'}</p>
        <h1>{workspace.title}</h1>
        <p className="page-subtitle">{workspace.description}</p>
      </header>
      <div className="workspace-layout">
        <section className="workspace-panel" aria-labelledby="query-heading">
          <h2 id="query-heading">Query editor</h2>
          <p className="workspace-note" id="editor-help">SQL runs in this browser. Your edits stay in this session.</p>
          <noscript><p className="workspace-note">Enable JavaScript to run SQL in this browser.</p></noscript>
          <form method="post" className="workspace-stack" aria-labelledby="query-heading" onSubmit={run}>
            <div className="workspace-field">
              <label htmlFor="viewer-sql">SQL query</label>
              <textarea id="viewer-sql" className="workspace-sql" rows={8} spellCheck={false} autoCapitalize="none"
                autoCorrect="off" maxLength={SQL_LIMIT} value={sql} onChange={(event) => edit(event.target.value)}
                readOnly={Boolean(activity)} aria-describedby="editor-help" required />
            </div>
            <div className="workspace-actions">
              <button type="submit" className="button orange" disabled={Boolean(activity)}><Play size={15} aria-hidden="true" /> Run Query</button>
              <button type="button" className="button outline" onClick={reset}><RotateCcw size={15} aria-hidden="true" /> Reset</button>
              {demoFix && <button type="button" className="button subtle" onClick={() => edit(demoFix)} disabled={Boolean(activity)}>Load corrected SQL</button>}
            </div>
          </form>
          {error && <p className="workspace-feedback workspace-error" role="alert">{error}</p>}
          <div role="status" className="workspace-status">
            {activity || (result && (result.matches ? 'Check passed. The query returned the expected result.' : 'Check failed. The query did not return the expected result.'))}
          </div>
          {result && (result.columns.length > 0
            ? <DataTable title="Query result" columns={result.columns} rows={result.rows} />
            : <p className="workspace-note">This query returned no columns.</p>)}
          {result?.truncated && <p className="workspace-note">Showing the first 50 rows.</p>}
        </section>
        <aside className="workspace-stack">
          <section className="workspace-panel" aria-labelledby="check-heading">
            <h2 id="check-heading">Reproduction check</h2>
            <ReproductionCheck workspace={workspace} isDemo={Boolean(demoFix)} />
          </section>
          <section className="workspace-panel" aria-labelledby="tables-heading">
            <h2 id="tables-heading">Generated tables</h2>
            <WorkspaceDetails workspace={workspace} />
          </section>
        </aside>
      </div>
    </main>
  );
}
