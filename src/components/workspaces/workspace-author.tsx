'use client';

import { ArrowUpRight, FlaskConical, Link2 } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { TransactionPage, TransactionSource, TransactionWorkspace } from '@/lib/workspaces/transaction-model';
import { TransactionCheck, TransactionDetails } from './workspace-details';
import { WorkspaceOwner, type PublishedLink } from './workspace-owner';

type Preview = { workspace: TransactionWorkspace; previewToken: string };
const emptyPage: TransactionPage = { transactions: [], next: null };

async function authorAction<T>(body: unknown, key = ''): Promise<T> {
  const response = await fetch('/api/v1/workspaces', {
    method: 'POST', body: JSON.stringify(body), signal: AbortSignal.timeout(30_000),
    headers: { 'Content-Type': 'application/json', ...(key && { Authorization: `Bearer ${key}` }) },
  });
  const json = await response.json();
  if (!response.ok) throw new Error(json.error || 'ReplayDB could not complete the request.');
  return json as T;
}

export function WorkspaceAuthor() {
  const [source, setSource] = useState<TransactionSource>('demo');
  const [page, setPage] = useState<TransactionPage>(emptyPage);
  const [selected, setSelected] = useState('');
  const [preview, setPreview] = useState<Preview>();
  const [published, setPublished] = useState<PublishedLink>();
  const [activity, setActivity] = useState('Loading transactions…');
  const [error, setError] = useState('');
  const [liveConnected, setLiveConnected] = useState(false);
  const liveKey = useRef('');
  const keyInput = useRef<HTMLInputElement>(null);
  const previewHeading = useRef<HTMLHeadingElement>(null);
  const busy = Boolean(activity);

  useEffect(() => {
    let current = true;
    authorAction<TransactionPage>({ action: 'list-transactions', source: 'demo' })
      .then((page) => { if (current) setPage(page); })
      .catch((error: Error) => { if (current) setError(error.message); })
      .finally(() => { if (current) setActivity(''); });
    return () => { current = false; };
  }, []);

  async function act(message: string, action: () => Promise<void>) {
    setActivity(message);
    setError('');
    try {
      await action();
    } catch (error) {
      setError(error instanceof Error ? error.message : 'ReplayDB could not complete the request.');
    } finally {
      setActivity('');
    }
  }

  async function loadPage(from: TransactionSource, before?: string, key = liveKey.current) {
    const next = await authorAction<TransactionPage>({ action: 'list-transactions', source: from, before }, key);
    setPage((current) => before ? { transactions: [...current.transactions, ...next.transactions], next: next.next } : next);
  }

  function choose(id: string) {
    setSelected(id);
    setPreview(undefined);
    setError('');
  }

  function changeSource(next: TransactionSource) {
    setSource(next);
    setPage(emptyPage);
    choose('');
    setLiveConnected(false);
    liveKey.current = '';
    if (next === 'demo') void act('Loading demo transactions…', () => loadPage('demo'));
  }

  function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const key = keyInput.current?.value.trim() ?? '';
    void act('Loading live transactions…', async () => {
      await loadPage('live', undefined, key);
      liveKey.current = key;
      setLiveConnected(true);
    });
  }

  function simulate() {
    void act('Running the joined settlement incident…', async () => {
      const response = await fetch('/api/v1/demo', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'inject_bug' }), signal: AbortSignal.timeout(30_000),
      });
      const json = await response.json();
      if (!response.ok || !json.success) throw new Error('ReplayDB could not run the demo incident. Try again.');
      await loadPage('demo');
      choose(json.data.bugTransactionId);
    });
  }

  function buildPreview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) return;
    setPreview(undefined);
    void act('Generating fictional rows and query context…', async () => {
      setPreview(await authorAction<Preview>({ action: 'preview-transaction', source, id: selected }, liveKey.current));
      requestAnimationFrame(() => previewHeading.current?.focus());
    });
  }

  function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!preview) return;
    const approved = new FormData(event.currentTarget).get('approved') === 'on';
    void act('Publishing the approved workspace…', async () => {
      setPublished(await authorAction<PublishedLink>({ action: 'publish', previewToken: preview.previewToken, approved }));
      setPreview(undefined);
      requestAnimationFrame(() => document.getElementById('published-heading')?.focus());
    });
  }

  return (
    <main className="shell page-container workspace-page">
      <header className="workspace-intro workspace-intro-action">
        <div>
          <h1>Shareable <em>Workspaces.</em></h1>
          <p className="page-subtitle">Select a transaction. ReplayDB generates fictional rows, before and after snapshots, and the available join context.</p>
        </div>
        <Link href="/workspaces/demo" className="button outline" prefetch={false}>Open joined demo <ArrowUpRight size={16} aria-hidden="true" /></Link>
      </header>
      <div className="workspace-layout workspace-picker-layout">
        <div className="workspace-stack">
          <section className="workspace-panel workspace-stack" aria-labelledby="transactions-heading">
            <h2 id="transactions-heading">Select a transaction</h2>
            <fieldset className="workspace-snapshot" disabled={busy}>
              <legend>Ledger</legend>
              {(['demo', 'live'] satisfies TransactionSource[]).map((ledger) => (
                <label key={ledger}>
                  <input type="radio" name="ledger" value={ledger} checked={source === ledger} onChange={() => changeSource(ledger)} />
                  {ledger === 'demo' ? 'Demo ledger' : 'Live ledger'}
                </label>
              ))}
            </fieldset>
            {source === 'live' && !liveConnected ? (
              <form method="post" className="workspace-stack" onSubmit={connect} aria-label="Connect to live ledger">
                <div className="workspace-field">
                  <label htmlFor="team-author-key">Team author key</label>
                  <input ref={keyInput} id="team-author-key" type="password" minLength={32} maxLength={256} required autoComplete="off" />
                  <p className="workspace-note">Ask your ReplayDB administrator for access to the live transaction ledger.</p>
                </div>
                <div className="workspace-actions"><button type="submit" className="button outline" disabled={busy}>Load live transactions</button></div>
              </form>
            ) : (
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
                    onClick={() => void act('Loading more transactions…', () => loadPage(source, page.next!))}>Load more transactions</button></div>
                )}
                <div className="workspace-actions">
                  <button type="submit" className="button orange" disabled={!selected || busy}>Create workspace preview</button>
                  {source === 'demo' && <button type="button" className="button outline" onClick={simulate} disabled={busy}><FlaskConical size={16} aria-hidden="true" /> Simulate joined incident</button>}
                </div>
              </form>
            )}
            <p className="workspace-status" role="status">{activity}</p>
            {error && <p className="workspace-feedback workspace-error" role="alert">{error}</p>}
          </section>
          <WorkspaceOwner key={published?.id} published={published} />
        </div>

        {preview ? (
          <section className="workspace-panel workspace-stack" aria-labelledby="preview-heading">
            <h2 id="preview-heading" tabIndex={-1} ref={previewHeading}>Review for publication</h2>
            <div><h3>{preview.workspace.title}</h3><p className="workspace-note">{preview.workspace.description}</p></div>
            <TransactionCheck workspace={preview.workspace} />
            <div><h3>Starter SQL</h3><pre>{preview.workspace.query}</pre></div>
            {preview.workspace.correctedQuery && <details className="workspace-disclosure"><summary>Corrected SQL</summary><pre>{preview.workspace.correctedQuery}</pre></details>}
            <TransactionDetails workspace={preview.workspace} />
            <details className="workspace-disclosure"><summary>Exact link payload</summary><pre>{JSON.stringify(preview.workspace, null, 2)}</pre></details>
            <form method="post" className="workspace-stack" aria-labelledby="preview-heading" onSubmit={publish}>
              <div className="workspace-approval">
                <input id="approve-share" name="approved" type="checkbox" required />
                <label htmlFor="approve-share">I reviewed the generated tables, rows, and query context. Anyone with the link may see this preview.</label>
              </div>
              <div className="workspace-actions"><button type="submit" className="button dark" disabled={busy}><Link2 size={16} aria-hidden="true" /> Publish workspace</button></div>
            </form>
          </section>
        ) : (
          <section className="workspace-panel workspace-stack" aria-labelledby="before-sharing-heading">
            <h2 id="before-sharing-heading">What the developer receives</h2>
            <p className="workspace-note">A browser database with fictional rows, the captured changes, and editable SQL. You review the exact contents before the link is created.</p>
          </section>
        )}
      </div>
    </main>
  );
}
