'use client';

import { BotMessageSquare, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { BugExplanation } from '@/lib/workspaces/assistant-evidence';
import { BrowserWorkspaceSession } from '@/lib/workspaces/browser-session';
import { testWorkspaceFix, type FixCheck } from '@/lib/workspaces/fix-check';
import { hasReproduction, type PublishedWorkspace } from '@/lib/workspaces/transaction-model';
import { ReproductionCheck, TransactionCheck } from './workspace-details';
import type { PublishedLink } from './workspace-owner';

type Activity = 'Explaining the bug' | 'Testing the suggested SQL';

export function WorkspaceAssistantLauncher({ children }: { children: ReactNode }) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button type="button" className="workspace-assistant-launcher" aria-label="Chat with AI about this bug"
        aria-haspopup="dialog" aria-controls={id} title="Chat with AI about this bug" onClick={() => dialog.current?.showModal()}>
        <BotMessageSquare size={25} aria-hidden="true" />
      </button>
      <dialog id={id} ref={dialog} className="workspace-assistant-drawer" aria-labelledby={`${id}-title`}>
        <header className="workspace-assistant-header">
          <BotMessageSquare size={22} aria-hidden="true" />
          <h1 id={`${id}-title`}>Chat with AI</h1>
          <form method="dialog">
            <button type="submit" className="workspace-assistant-close" aria-label="Close AI chat"><X size={21} aria-hidden="true" /></button>
          </form>
        </header>
        {children}
      </dialog>
    </>
  );
}

export function WorkspaceAssistant({ workspace, link, configured, revoked }: {
  workspace: PublishedWorkspace; link?: PublishedLink; configured: boolean; revoked: boolean;
}) {
  const title = useId();
  const [explanation, setExplanation] = useState<BugExplanation>();
  const [checks, setChecks] = useState<FixCheck[]>();
  const [activity, setActivity] = useState<Activity>();
  const [error, setError] = useState('');
  const operation = useRef<AbortController | null>(null);
  const session = useRef<BrowserWorkspaceSession | null>(null);
  const verified = hasReproduction(workspace);

  useEffect(() => () => {
    operation.current?.abort();
    session.current?.close();
  }, []);

  async function perform(label: Activity, action: (signal: AbortSignal) => Promise<void>) {
    if (operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    setActivity(label);
    setError('');
    setChecks(undefined);
    try {
      await action(controller.signal);
    } catch (error) {
      if (!controller.signal.aborted) setError(error instanceof Error ? error.message : 'The assistant could not complete the request.');
    } finally {
      operation.current = null;
      if (!controller.signal.aborted) setActivity(undefined);
    }
  }

  function explain() {
    if (!verified || !link || !configured || revoked) return;
    void perform('Explaining the bug', async (signal) => {
      setExplanation(undefined);
      const response = await fetch(`/api/v1/workspaces/${link.id}/assistant`, {
        method: 'POST', headers: { Authorization: `Bearer ${link.ownerToken}` },
        signal: AbortSignal.any([signal, AbortSignal.timeout(29_000)]),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.explanation) throw new Error(data?.error || 'The assistant could not explain this bug. Try again.');
      if (!signal.aborted) setExplanation(data.explanation);
    });
  }

  function testFix() {
    if (!verified || !explanation || revoked) return;
    void perform('Testing the suggested SQL', async (signal) => {
      const result = await testWorkspaceFix(workspace, explanation.suggestedSql, async (fixture, sql) => {
        signal.throwIfAborted();
        const current = new BrowserWorkspaceSession();
        session.current = current;
        try {
          await current.openFixture(fixture);
          signal.throwIfAborted();
          return await current.run(sql);
        } finally {
          current.close();
          session.current = null;
        }
      });
      if (!signal.aborted) setChecks(result);
    });
  }

  const unavailable = revoked ? 'This workspace has been revoked.'
    : !verified ? 'Explanation is unavailable until the workspace has a verified reproduction check.'
    : !link ? 'Review and publish this workspace to enable Explain This Bug.'
    : !configured ? 'The AI assistant is unavailable. A model provider has not been configured.' : '';
  const passed = checks?.every(({ result }) => result?.matches);
  const currency = workspace.version === 2 || workspace.check.kind === 'sum-parent-once';
  const display = (value: string | number) => currency && /^-?\d+(\.\d+)?$/.test(String(value))
    ? `₹${Number(value).toLocaleString('en-IN')}` : value;

  return (
    <section className="workspace-panel workspace-stack workspace-assistant-thread" aria-labelledby={title}>
      <h2 id={title}>Workspace reproduction</h2>
      <div><h3>{workspace.title}</h3>{workspace.version === 1 ? <ReproductionCheck workspace={workspace} /> : <TransactionCheck workspace={workspace} />}</div>
      <div className={explanation ? 'workspace-assistant-sql' : undefined}>
        <div><h3>Original SQL</h3><pre>{workspace.query}</pre></div>
        {explanation && <div><h3>Suggested SQL</h3><pre>{explanation.suggestedSql}</pre></div>}
      </div>
      {unavailable ? <p className="workspace-note">{unavailable}</p> : (
        <>
          <p className="workspace-note">This sends the approved fictional rows, relevant schema, original SQL, and reproduction result to the model provider.</p>
          <div className="workspace-actions"><button type="button" className="button dark" onClick={explain} disabled={Boolean(activity)}>Explain This Bug</button></div>
        </>
      )}
      {explanation && (
        <div className="workspace-stack workspace-assistant-reply">
          <div><h3>What happened</h3><p className="workspace-note">{explanation.observedFailure}</p></div>
          <div><h3>How the query produced it</h3>
            <ul className="workspace-relationships">{explanation.explanation.map(({ text, evidence }, index) => (
              <li key={index}><p>{text}</p>{evidence.map(({ ref, detail }) => <code key={ref}>{detail}</code>)}</li>
            ))}</ul>
          </div>
          <div><h3>Why the change could help</h3><p className="workspace-note">{explanation.whyItHelps}</p></div>
          {explanation.uncertainties.length > 0 && <div><h3>Uncertainty</h3><ul className="workspace-relationships">{explanation.uncertainties.map((text, index) => <li key={index}>{text}</li>)}</ul></div>}
          {!checks && <p className="workspace-note">The suggested query has yet to be tested.</p>}
          <div className="workspace-actions"><button type="button" className="button orange" onClick={testFix} disabled={Boolean(activity) || revoked}>Test Suggested Fix</button></div>
        </div>
      )}
      {activity && <div className="workspace-stack"><span className="workspace-note">{activity}…</span><progress aria-label={activity} /></div>}
      {error && <p className="workspace-feedback workspace-error" role="alert">{error}</p>}
      <p className="workspace-status" role="status">{checks ? (passed ? 'Passed on both fixtures.' : 'Failed the workspace check.') : explanation && !activity ? 'Explanation ready.' : ''}</p>
      {checks && <div className="workspace-table-wrap" tabIndex={0} role="region" aria-label="Suggested fix results">
        <table className="workspace-table">
          <caption>Suggested fix results</caption>
          <thead><tr><th scope="col">Fixture</th><th scope="col">Expected</th><th scope="col">Actual</th><th scope="col">Check</th></tr></thead>
          <tbody>{checks.map(({ label, expected, result, error }) => {
            const actual = result && (result.rows.length === 1 && result.columns.length === 1
              ? display(result.rows[0][0] ?? 'NULL') : `${result.rows.length}${result.truncated ? '+' : ''} rows × ${result.columns.length} columns`);
            return <tr key={label}><th scope="row">{label}</th><td>{display(expected)}</td><td>{actual ?? error}</td><td>{result?.matches ? 'Pass' : 'Fail'}</td></tr>;
          })}</tbody>
        </table>
      </div>}
    </section>
  );
}
