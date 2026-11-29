import { createHash } from 'node:crypto';
import { WorkspaceError, type WorkspaceInput } from './model';
import { newToken, workspaceTokenPattern, WorkspaceStore } from './store';
import { verifyWorkspace } from './verify';
import type { PublishedWorkspace } from './transaction-model';

const PREVIEW_LIFETIME = 15 * 60 * 1_000;
const PREVIEW_LIMIT = 128;

export class WorkspacePublication {
  private readonly pending = new Map<string, { workspace: PublishedWorkspace; expires: number }>();
  private generating = false;

  constructor(private readonly store = new WorkspaceStore()) {}

  preview(input: WorkspaceInput) {
    return this.prepare(() => verifyWorkspace(input));
  }

  async prepare<T extends PublishedWorkspace>(generate: () => Promise<T>) {
    this.store.assertConfigured();
    if (this.generating) throw new WorkspaceError('Another workspace is being verified. Try again shortly.', 503);
    this.generating = true;
    try {
      const workspace = await generate();
      const previewToken = newToken();
      const expires = Date.now() + PREVIEW_LIFETIME;
      if (this.store.hosted) {
        await this.store.hosted.savePreview(previewToken, { workspace, expires });
        return { workspace, previewToken };
      }
      for (const [token, preview] of this.pending) {
        if (preview.expires <= Date.now()) this.pending.delete(token);
      }
      // Bound unapproved data in memory, even if authors abandon their drafts.
      const oldest = this.pending.keys().next().value;
      if (this.pending.size >= PREVIEW_LIMIT && oldest) this.pending.delete(oldest);
      this.pending.set(previewToken, { workspace, expires });
      return { workspace, previewToken };
    } finally {
      this.generating = false;
    }
  }

  async publish(previewToken: string, approved: boolean) {
    if (!approved) throw new WorkspaceError('Approve the preview before publishing.', 403);
    if (!workspaceTokenPattern.test(previewToken)) throw unavailablePreview();
    this.store.assertConfigured();
    if (this.store.hosted) {
      const preview = await this.store.hosted.getPreview(previewToken);
      if (!preview || preview.expires <= Date.now()) throw unavailablePreview();
      return this.store.publish(preview.workspace, hostedLink(previewToken));
    }
    const preview = this.pending.get(previewToken);
    if (!preview || preview.expires <= Date.now()) {
      this.pending.delete(previewToken);
      throw unavailablePreview();
    }

    // Consume the capability before writing so simultaneous requests cannot
    // publish the same preview twice. A failed write can be retried.
    this.pending.delete(previewToken);
    try {
      return await this.store.publish(preview.workspace);
    } catch (error) {
      if (this.pending.size < PREVIEW_LIMIT) this.pending.set(previewToken, preview);
      throw error;
    }
  }
}

function unavailablePreview() {
  return new WorkspaceError('This preview is unavailable or has expired. Create a new preview, then approve and publish it.', 403);
}

function hostedLink(previewToken: string) {
  // The preview capability has 192 bits of entropy. Separate hashes let
  // any function recover the same link on retry without storing its owner key.
  const derive = (purpose: string) => createHash('sha256').update(`replaydb:${purpose}:${previewToken}`)
    .digest().subarray(0, 24).toString('base64url');
  return { id: derive('workspace-id'), ownerToken: derive('owner-key') };
}
