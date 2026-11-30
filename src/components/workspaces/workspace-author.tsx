'use client';

import { FlaskConical, Link2 } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { hasReproduction, type PublishedWorkspace, type TransactionPage, type TransactionWorkspace } from '@/lib/workspaces/transaction-model';
import { WorkspaceAssistant, WorkspaceAssistantLauncher } from './workspace-assistant';
import { TransactionCheck, TransactionDetails } from './workspace-details';
import { WorkspaceOwner, type PublishedLink } from './workspace-owner';

type Preview = { workspace: TransactionWorkspace; previewToken: string };
type PublishedReplay = { link: PublishedLink; workspace: PublishedWorkspace };
const emptyPage: TransactionPage = { transactions: [], next: null };

async function authorAction<T>(body: unknown): Promise<T> {
  const response = await fetch('/api/v1/workspaces', {
    method: 'POST', body: JSON.stringify(body), signal: AbortSignal.timeout(30_000),
    headers: { 'Content-Type': 'application/json' },
  });
  const json = await response.json().catch(() => null);
  if (!response.ok || !json) throw new Error(json?.error || 'ReplayDB could not complete the request.');
  return json as T;
}

export function WorkspaceAuthor({ assistantConfigured }: { assistantConfigured: boolean }) {
  const [page, setPage] = useState<TransactionPage>(emptyPage);
  const [selected, setSelected] = useState('');
  const [preview, setPreview] = useState<Preview>();
  const [completed, setCompleted] = useState<PublishedReplay>();
  const [revoked, setRevoked] = useState(false);
  const [activity, setActivity] = useState('Loading transactions…');
  const [error, setError] = useState('');
  const [publishError, setPublishError] = useState('');
  const [chatDraft, setChatDraft] = useState('');
  const previewHeading = useRef<HTMLHeadingElement>(null);
  const busy = Boolean(activity);

  useEffect(() => {
    let current = true;
    authorAction<TransactionPage>({ action: 'list-transactions' })
      .then((page) => { if (current) setPage(page); })
      .catch((error: Error) => { if (current) setError(error.message); })
      .finally(() => { if (current) setActivity(''); });
    return () => { current = false; };
  }, []);

  async function act(message: string, action: () => Promise<void>, reportError = setError) {
    setActivity(message);
    reportError('');
    try {
      await action();
    } catch (error) {
      reportError(error instanceof Error ? error.message : 'ReplayDB could not complete the request.');
    } finally {
      setActivity('');
    }
  }

  async function loadPage(before?: string) {
    const next = await authorAction<TransactionPage>({ action: 'list-transactions', before });
    setPage((current) => before ? { transactions: [...current.transactions, ...next.transactions], next: next.next } : next);
  }

  function choose(id: string) {
    setSelected(id);
    setPreview(undefined);
    setError('');
    setPublishError('');
  }

  function simulate() {
    void act('Running the joined settlement incident…', async () => {
      const response = await fetch('/api/v1/demo', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'inject_bug' }), signal: AbortSignal.timeout(30_000),
      });
      const json = await response.json();
      if (!response.ok || !json.success) throw new Error('ReplayDB could not run the demo incident. Try again.');
      await loadPage();
      choose(json.data.bugTransactionId);
    });
  }

  function buildPreview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) return;
    setPreview(undefined);
    setPublishError('');
    void act('Generating fictional rows and query context…', async () => {
      setPreview(await authorAction<Preview>({ action: 'preview-transaction', id: selected }));
      requestAnimationFrame(() => previewHeading.current?.focus());
    });
  }

  function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!preview) return;
    const approved = new FormData(event.currentTarget).get('approved') === 'on';
    void act('Publishing the approved workspace…', async () => {
      const link = await authorAction<PublishedLink>({ action: 'publish', previewToken: preview.previewToken, approved });
      openApproved(link, preview.workspace);
      requestAnimationFrame(() => document.getElementById('published-heading')?.focus());
    }, setPublishError);
  }

  function openApproved(link: PublishedLink, workspace: PublishedWorkspace) {
    setCompleted({ link, workspace });
    setRevoked(false);
    setPreview(undefined);
  }

  return (
    <main className="shell page-container workspace-page">
      <header className="workspace-intro">
        <h1>Shareable <em>Workspaces.</em></h1>
        <p className="page-subtitle">Select a ReplayDB transaction to share fictional rows, before and after snapshots, and the available join context.</p>
      </header>
      <div className="workspace-layout workspace-picker-layout">
        <div className="workspace-stack">
          <section className="workspace-panel workspace-stack" aria-labelledby="transactions-heading">
            <h2 id="transactions-heading">Select a transaction</h2>
            <form method="post" className="workspace-stack" aria-labelledby="transactions-heading" onSubmit={buildPreview}>
              <div className="workspace-table-wrap workspace-picker" tabIndex={0} role="region" aria-label="Recorded transactions">
                <table className="workspace-table">
                  <caption>Recorded transactions</caption>
                  <thead><tr><th scope="col">Select</th><th scope="col">Transaction</th><th scope="col">Tables</th><th scope="col">Changes</th></tr></thead>
                  <tbody>
                    {page.transactions.map(({ id, timestamp, operations, tables }) => (
                      <tr key={id} className={selected === id ? 'workspace-selected-transaction' : undefined}>
                        <td><input type="radio" name="transaction" aria-label={`Select transaction ${id}`} checked={selected === id} disabled={busy} onChange={() => choose(id)} /></td>
                        <th scope="row"><span>Tx {id}</span><time dateTime={timestamp}>{timestamp.slice(0, 10)}</time></th>
                        <td>{tables.join(', ')}</td><td>{operations}</td>
                      </tr>
                    ))}
                    {!page.transactions.length && <tr><td colSpan={4}>{busy ? 'Loading transactions…' : 'No transactions are available.'}</td></tr>}
                  </tbody>
                </table>
              </div>
              {page.next && (
                <div className="workspace-actions"><button type="button" className="button subtle" disabled={busy}
                  onClick={() => void act('Loading more transactions…', () => loadPage(page.next!))}>Load more transactions</button></div>
              )}
              <div className="workspace-actions">
                <button type="submit" className="button orange" disabled={!selected || busy}>Create workspace preview</button>
                <button type="button" className="button outline" onClick={simulate} disabled={busy}><FlaskConical size={16} aria-hidden="true" /> Simulate joined incident</button>
              </div>
            </form>
            <p className="workspace-status" role="status">{activity}</p>
            {error && <p className="workspace-feedback workspace-error" role="alert">{error}</p>}
          </section>
          <WorkspaceOwner key={completed?.link.id} published={completed?.link} onOpen={openApproved}
            onRevoke={(id) => { if (id === completed?.link.id) setRevoked(true); }} />
        </div>

        {preview ? (
          <section className="workspace-panel workspace-stack" aria-labelledby="preview-heading">
            <h2 id="preview-heading" tabIndex={-1} ref={previewHeading}>Review for publication</h2>
            <div><h3>{preview.workspace.title}</h3><p className="workspace-note">{preview.workspace.description}</p></div>
            <TransactionCheck workspace={preview.workspace} />
            <div><h3>{hasReproduction(preview.workspace) ? 'Failing SQL' : 'Starter SQL'}</h3><pre>{preview.workspace.query}</pre></div>
            {preview.workspace.correctedQuery && <details className="workspace-disclosure"><summary>Corrected SQL</summary><pre>{preview.workspace.correctedQuery}</pre></details>}
            <TransactionDetails workspace={preview.workspace} />
            <details className="workspace-disclosure"><summary>Exact link payload</summary><pre>{JSON.stringify(preview.workspace, null, 2)}</pre></details>
            <form method="post" className="workspace-stack" aria-labelledby="preview-heading" onSubmit={publish}>
              <div className="workspace-approval">
                <input id="approve-share" name="approved" type="checkbox" required />
                <label htmlFor="approve-share">I reviewed the generated tables, rows, and query context. Anyone with the link may see this preview.</label>
              </div>
              <div className="workspace-actions"><button type="submit" className="button dark" disabled={busy}><Link2 size={16} aria-hidden="true" /> Publish workspace</button></div>
              {hasReproduction(preview.workspace) && <p className="workspace-note">{assistantConfigured
                ? 'After publishing, open the chat icon to explain this reproduction.'
                : 'The AI assistant is unavailable. A model provider has not been configured.'}</p>}
              {publishError && <p className="workspace-feedback workspace-error" role="alert">{publishError}</p>}
            </form>
          </section>
        ) : (
          <section className="workspace-panel workspace-stack" aria-labelledby="before-sharing-heading">
            <h2 id="before-sharing-heading">What the developer receives</h2>
            <p className="workspace-note">A browser database with fictional rows, the captured changes, and editable SQL. You review the exact contents before the link is created.</p>
          </section>
        )}
      </div>
      <WorkspaceAssistantLauncher>
        {preview ? <WorkspaceAssistant key={preview.previewToken} workspace={preview.workspace} configured={assistantConfigured}
          revoked={false} draft={chatDraft} setDraft={setChatDraft} />
          : completed ? <WorkspaceAssistant key={completed.link.id} workspace={completed.workspace} link={completed.link}
            configured={assistantConfigured} revoked={revoked} draft={chatDraft} setDraft={setChatDraft} />
          : <WorkspaceAssistant configured={assistantConfigured} revoked={false} draft={chatDraft} setDraft={setChatDraft} />}
      </WorkspaceAssistantLauncher>
    </main>
  );
}
