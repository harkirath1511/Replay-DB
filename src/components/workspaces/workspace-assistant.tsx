'use client';

import { BotMessageSquare, Send, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type Dispatch, type FormEvent, type ReactNode, type SetStateAction } from 'react';
import type { ChatReply } from '@/lib/workspaces/assistant-evidence';
import { BrowserWorkspaceSession } from '@/lib/workspaces/browser-session';
import { testWorkspaceFix, type FixCheck } from '@/lib/workspaces/fix-check';
import { hasReproduction, type PublishedWorkspace } from '@/lib/workspaces/transaction-model';
import type { PublishedLink } from './workspace-owner';

type Activity = 'Waiting for a reply' | 'Testing the suggested SQL';
type Turn = { question: string; reply: ChatReply; checks?: FixCheck[] };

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

export function WorkspaceAssistant({ workspace, link, configured, revoked, draft, setDraft }: {
  workspace?: PublishedWorkspace; link?: PublishedLink; configured: boolean; revoked: boolean;
  draft: string; setDraft: Dispatch<SetStateAction<string>>;
}) {
  const inputId = useId();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [pendingQuestion, setPendingQuestion] = useState('');
  const [activity, setActivity] = useState<Activity>();
  const [error, setError] = useState('');
  const end = useRef<HTMLDivElement | null>(null);
  const operation = useRef<AbortController | null>(null);
  const session = useRef<BrowserWorkspaceSession | null>(null);
  const verified = workspace && hasReproduction(workspace) ? workspace : undefined;

  useEffect(() => () => {
    operation.current?.abort();
    session.current?.close();
  }, []);

  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' });
  }, [turns, pendingQuestion]);

  async function perform(label: Activity, action: (signal: AbortSignal) => Promise<void>) {
    if (operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    setActivity(label);
    setError('');
    try {
      await action(controller.signal);
    } catch (error) {
      if (!controller.signal.aborted) setError(error instanceof Error ? error.message : 'The assistant could not complete the request.');
    } finally {
      operation.current = null;
      if (!controller.signal.aborted) setActivity(undefined);
    }
  }

  function send(value: string) {
    const question = value.trim();
    if (!question || !verified || !link || !configured || revoked || operation.current) return;
    setDraft('');
    setPendingQuestion(question);
    void perform('Waiting for a reply', async (signal) => {
      try {
        const history = turns.slice(-3).map(({ question, reply }) => ({ question, answer: reply.answer.replace(/\s+/g, ' ') }));
        const response = await fetch(`/api/v1/workspaces/${link.id}/assistant`, {
          method: 'POST', headers: { Authorization: `Bearer ${link.ownerToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: question, history }), signal: AbortSignal.any([signal, AbortSignal.timeout(29_000)]),
        });
        const data = await response.json().catch(() => null);
        if (!response.ok || !data?.reply) throw new Error(data?.error || 'The assistant could not reply. Try again.');
        if (!signal.aborted) setTurns((previous) => [...previous, { question, reply: data.reply }]);
      } catch (error) {
        if (!signal.aborted) setDraft((current) => current || question);
        throw error;
      } finally {
        if (!signal.aborted) setPendingQuestion('');
      }
    });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    send(draft);
  }

  function testFix(index: number, sql: string) {
    if (!verified || revoked) return;
    void perform('Testing the suggested SQL', async (signal) => {
      const checks = await testWorkspaceFix(verified, sql, async (fixture, candidate) => {
        signal.throwIfAborted();
        const current = new BrowserWorkspaceSession();
        session.current = current;
        try {
          await current.openFixture(fixture);
          signal.throwIfAborted();
          return await current.run(candidate);
        } finally {
          current.close();
          session.current = null;
        }
      });
      if (!signal.aborted) setTurns((previous) => previous.map((turn, i) => i === index ? { ...turn, checks } : turn));
    });
  }

  const unavailable = revoked ? 'This workspace has been revoked.'
    : !verified ? 'Create a workspace preview with a reproduced bug to start chatting.'
    : !link ? 'Publish the reviewed workspace to start chatting about this bug.'
    : !configured ? 'Set GROQ_API_KEY on the server to enable chat.' : '';
  const currency = workspace?.version === 2 || workspace?.check.kind === 'sum-parent-once';

  return (
    <section className="workspace-assistant-thread" aria-label="Chat about the workspace">
      <div className="workspace-chat-messages" role="log" aria-label="Conversation">
        {workspace && <p className="workspace-note workspace-chat-topic">{workspace.title}</p>}
        {!turns.length && !pendingQuestion && !unavailable && <div className="workspace-stack">
          <p className="workspace-note">Ask about the query, the generated rows, or a possible fix.</p>
          <div><button type="button" className="button outline" disabled={Boolean(activity)}
            onClick={() => send('Explain this bug and suggest a fix I can test.')}>Explain This Bug</button></div>
        </div>}
        {turns.map(({ question, reply, checks }, index) => (
          <div className="workspace-stack" key={index}>
            <p className="workspace-chat-question">{question}</p>
            <div className="workspace-panel workspace-stack workspace-assistant-reply">
              <p className="workspace-chat-answer">{reply.answer}</p>
              {reply.evidence.length > 0 && <details className="workspace-disclosure"><summary>Evidence</summary>
                <ul className="workspace-relationships">{reply.evidence.map(({ ref, detail }) => <li key={ref}><code>{detail}</code></li>)}</ul>
              </details>}
              {reply.suggestedSql && <>
                <details className="workspace-disclosure"><summary>Compare SQL</summary>
                  <div className="workspace-assistant-sql"><div><h3>Original SQL</h3><pre>{workspace?.query}</pre></div>
                    <div><h3>Suggested SQL</h3><pre>{reply.suggestedSql}</pre></div></div>
                </details>
                <div><button type="button" className="button orange" onClick={() => testFix(index, reply.suggestedSql!)}
                  disabled={Boolean(activity) || revoked}>Test Suggested Fix</button></div>
              </>}
              {checks && <ChatFixResults checks={checks} currency={currency} />}
            </div>
          </div>
        ))}
        {pendingQuestion && <p className="workspace-chat-question">{pendingQuestion}</p>}
        <div ref={end} />
      </div>
      <div className="workspace-chat-footer">
        {unavailable && <p id={`${inputId}-availability`} className="workspace-note">{unavailable}</p>}
        {activity && <div className="workspace-chat-progress"><span className="workspace-note">{activity}…</span><progress aria-label={activity} /></div>}
        {error && <p className="workspace-feedback workspace-error" role="alert">{error}</p>}
        <form className="workspace-field workspace-chat-composer" onSubmit={submit}>
          <label className="sr-only" htmlFor={inputId}>Message</label>
          <input id={inputId} type="text" autoComplete="off" maxLength={400} placeholder="Ask about this bug…" value={draft}
            onChange={(event) => setDraft(event.target.value)} aria-describedby={unavailable ? `${inputId}-availability` : undefined} required />
          <button type="submit" className="button dark" disabled={Boolean(unavailable || activity) || !draft.trim()}>
            <Send size={15} aria-hidden="true" /> Send
          </button>
        </form>
      </div>
    </section>
  );
}

function ChatFixResults({ checks, currency }: { checks: FixCheck[]; currency: boolean }) {
  const display = (value: string | number) => currency && /^-?\d+(\.\d+)?$/.test(String(value))
    ? `₹${Number(value).toLocaleString('en-IN')}` : value;
  return <>
      <p className="workspace-status" role="status">{checks.every(({ result }) => result?.matches) ? 'Passed on both fixtures.' : 'Failed the workspace check.'}</p>
      <div className="workspace-table-wrap" tabIndex={0} role="region" aria-label="Suggested fix results">
        <table className="workspace-table">
          <caption>Suggested fix results</caption>
          <thead><tr><th scope="col">Fixture</th><th scope="col">Expected</th><th scope="col">Actual</th><th scope="col">Check</th></tr></thead>
          <tbody>{checks.map(({ label, expected, result, error }) => {
            const actual = result && (result.rows.length === 1 && result.columns.length === 1
              ? display(result.rows[0][0] ?? 'NULL') : `${result.rows.length}${result.truncated ? '+' : ''} rows × ${result.columns.length} columns`);
            return <tr key={label}><th scope="row">{label}</th><td>{display(expected)}</td><td>{actual ?? error}</td><td>{result?.matches ? 'Pass' : 'Fail'}</td></tr>;
          })}</tbody>
        </table>
      </div>
    </>;
}
