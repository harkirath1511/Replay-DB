import { WorkspaceError, type WorkspaceInput } from './model';
import { newToken, WorkspaceStore } from './store';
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
    if (this.generating) throw new WorkspaceError('Another workspace is being verified. Try again shortly.', 503);
    this.generating = true;
    try {
      const workspace = await generate();
      const previewToken = newToken();
      for (const [token, preview] of this.pending) {
        if (preview.expires <= Date.now()) this.pending.delete(token);
      }
      // Bound unapproved data in memory, even if authors abandon their drafts.
      const oldest = this.pending.keys().next().value;
      if (this.pending.size >= PREVIEW_LIMIT && oldest) this.pending.delete(oldest);
      this.pending.set(previewToken, { workspace, expires: Date.now() + PREVIEW_LIFETIME });
      return { workspace, previewToken };
    } finally {
      this.generating = false;
    }
  }

  async publish(previewToken: string, approved: boolean) {
    if (!approved) throw new WorkspaceError('Approve the preview before publishing.', 403);
    const preview = this.pending.get(previewToken);
    if (!preview || preview.expires <= Date.now()) {
      this.pending.delete(previewToken);
      throw new WorkspaceError('This preview is unavailable or has expired. Create a new preview, then approve and publish it.', 403);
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
