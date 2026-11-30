'use client';

import { ArrowUpRight, Copy } from 'lucide-react';
import { useRef, useState, type FormEvent } from 'react';
import type { PublishedWorkspace } from '@/lib/workspaces/transaction-model';

export type PublishedLink = { id: string; ownerToken: string };

export function WorkspaceOwner({ published, onOpen, onRevoke }: {
  published?: PublishedLink;
  onOpen: (link: PublishedLink, workspace: PublishedWorkspace) => void;
  onRevoke: (id: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [revoked, setRevoked] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const keyInput = useRef<HTMLInputElement>(null);
  const link = published ? `${window.location.origin}/workspaces/${published.id}` : '';

  async function copy(value: string, name: string) {
    setError('');
    try {
      await navigator.clipboard.writeText(value);
      setNotice(`${name} copied.`);
    } catch {
      setError(`Select the ${name.toLowerCase()} field and copy it manually.`);
    }
  }

  async function manage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setNotice('');
    const form = event.currentTarget;
    const revoking = ((event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null)?.value === 'revoke';
    const fields = new FormData(form);
    const target = String(fields.get('shareLink') ?? '').trim();
    const ownerKey = keyInput.current?.value.trim() ?? '';
    const url = URL.canParse(target, window.location.origin) ? new URL(target, window.location.origin) : null;
    const id = url?.origin === window.location.origin && url.pathname.match(/^\/workspaces\/([\w-]{32})\/?$/)?.[1];
    if (!id || !/^[\w-]{32}$/.test(ownerKey)) {
      setError('Enter a published link from this ReplayDB instance and its private owner key.');
      return;
    }

    setBusy(true);
    try {
      const response = await fetch(`/api/v1/workspaces/${id}${revoking ? '' : '/assistant'}`, {
        method: revoking ? 'DELETE' : 'GET', cache: 'no-store',
        headers: { Authorization: `Bearer ${ownerKey}` }, signal: AbortSignal.timeout(10_000),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || !body) throw new Error(body?.error || 'The owner request could not be completed.');
      if (revoking) {
        setNotice('Link revoked. New visits to the URL will show it is unavailable.');
        setRevoked(id === published?.id);
        onRevoke(id);
        form.reset();
      } else {
        onOpen({ id, ownerToken: ownerKey }, body.workspace);
      }
    } catch (error) {
      setError(error instanceof Error ? error.message : 'The owner request could not be completed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="workspace-panel workspace-stack" aria-labelledby="published-heading">
      <h2 id="published-heading" tabIndex={-1}>{published ? 'Workspace published' : 'Manage a published link'}</h2>
      {published && !revoked && (
        <div className="workspace-stack">
          <p className="workspace-note">Send the workspace link to your teammate. Save the private owner key separately to reopen the author view or revoke the link.</p>
          <div className="workspace-field">
            <label htmlFor="published-url">Workspace link</label>
            <div className="workspace-inline">
              <input id="published-url" name="publishedUrl" value={link} readOnly />
              <button type="button" className="button outline" aria-label="Copy workspace link" onClick={() => void copy(link, 'Workspace link')}><Copy size={14} aria-hidden="true" /></button>
            </div>
          </div>
          <div className="workspace-field">
            <label htmlFor="published-key">Private owner key</label>
            <div className="workspace-inline">
              <input id="published-key" name="publishedKey" type="password" autoComplete="off" value={published.ownerToken} readOnly />
              <button type="button" className="button outline" aria-label="Copy private owner key" onClick={() => void copy(published.ownerToken, 'Private owner key')}><Copy size={14} aria-hidden="true" /></button>
            </div>
          </div>
          <a href={link} target="_blank" rel="noreferrer" className="text-link">Open shared workspace <ArrowUpRight size={14} aria-hidden="true" /></a>
        </div>
      )}
      {!revoked && (
        <details className="workspace-disclosure">
          <summary>Open as author or revoke a link</summary>
          <form method="post" className="workspace-stack workspace-revoke-form" aria-labelledby="published-heading" onSubmit={manage}>
            <div className="workspace-field">
              <label htmlFor="revoke-url">Published workspace link</label>
              <input name="shareLink" id="revoke-url" type="url" maxLength={300} defaultValue={link} required />
            </div>
            <div className="workspace-field">
              <label htmlFor="revoke-key">Owner key for this link</label>
              <input ref={keyInput} id="revoke-key" type="password" autoComplete="off" maxLength={32} defaultValue={published?.ownerToken} required />
            </div>
            <p className="workspace-note">Revoking a link permanently disables it.</p>
            <div className="workspace-actions">
              <button type="submit" value="open" className="button outline" disabled={busy}>Open as author</button>
              <button type="submit" value="revoke" className="button outline workspace-danger" disabled={busy}>Revoke link</button>
            </div>
          </form>
        </details>
      )}
      {error && <p className="workspace-feedback workspace-error" role="alert">{error}</p>}
      <p className="workspace-status" role="status">{notice}</p>
    </section>
  );
}
