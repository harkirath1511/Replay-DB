import { BlobPreconditionFailedError, get, put } from '@vercel/blob';
import { nextAssistantWindow, type AssistantWindow } from './assistant-rate-window';
import { WorkspaceError } from './model';
import type { PublishedWorkspace } from './transaction-model';

export type WorkspaceLink = { id: string; ownerToken: string };
export type StoredWorkspace = { workspace: PublishedWorkspace; ownerHash: string };
export type HostedPreview = { workspace: PublishedWorkspace; expires: number };
type PublishedRecord = StoredWorkspace | { revoked: true };

const draftPath = (token: string) => `replaydb/previews/${token}.json`;
const sharePath = (id: string) => `replaydb/published/${id}.json`;

function storageFailure(operation: string) {
  // Avoid logging tokens, paths, workspace contents, or SDK request details.
  console.error(`[workspaces] Private Blob operation failed: ${operation}`);
  return new WorkspaceError('ReplayDB could not access its hosted workspace storage. Try again shortly.', 503);
}

async function read<T>(path: string, abortSignal = AbortSignal.timeout(8_000)) {
  try {
    // A cached copy could serve a workspace after it has been revoked.
    const result = await get(path, { access: 'private', useCache: false, abortSignal });
    if (!result) return null;
    if (result.statusCode !== 200) throw new Error('Unexpected storage response');
    return { data: await new Response(result.stream).json() as T, etag: result.blob.etag };
  } catch {
    throw storageFailure('read');
  }
}

function write(path: string, data: object, options: { ttlDays?: number; ifMatch?: string; abortSignal?: AbortSignal } = {}) {
  return put(path, JSON.stringify(data), {
    access: 'private', contentType: 'application/json', addRandomSuffix: false,
    allowOverwrite: options.ifMatch !== undefined, abortSignal: AbortSignal.timeout(8_000),
    ...options,
  });
}

export class BlobWorkspaceStore {
  async savePreview(token: string, preview: HostedPreview) {
    try {
      // Blob removes the private draft later. The application enforces the
      // actual, shorter expiry for approval and retries.
      await write(draftPath(token), preview, { ttlDays: 1 });
    } catch {
      throw storageFailure('save preview');
    }
  }

  async getPreview(token: string) {
    return (await read<HostedPreview>(draftPath(token)))?.data;
  }

  async publish(id: string, record: StoredWorkspace) {
    const path = sharePath(id);
    try {
      await write(path, record);
    } catch {
      // If a write completed before its response was lost, a retry returns
      // the same link and owner key derived for the private draft.
      const current = (await read<PublishedRecord>(path))?.data;
      if (current && 'revoked' in current) {
        throw new WorkspaceError('This workspace was revoked. Create a new preview to share it again.', 410);
      }
      if (current?.ownerHash !== record.ownerHash) throw storageFailure('publish');
    }
  }

  async getPublished(id: string) {
    const result = await read<PublishedRecord>(sharePath(id));
    if (!result || 'revoked' in result.data) return null;
    return { record: result.data, etag: result.etag };
  }

  async reserveAssistantRequest(id: string, minute: number, signal: AbortSignal) {
    const abortSignal = AbortSignal.any([signal, AbortSignal.timeout(4_000)]);
    const path = `replaydb/assistant-rate/${minute}.json`;
    for (let attempt = 0; attempt < 4; attempt++) {
      const found = await read<AssistantWindow>(path, abortSignal);
      const next = nextAssistantWindow(id, found?.data);
      if (!next) return false;
      try {
        await write(path, next, { ifMatch: found?.etag, ttlDays: 1, abortSignal });
        return true;
      } catch (error) {
        // Initial writes cannot overwrite a slot created by another instance.
        // A racing update needs the latest ETag before retrying.
        if (abortSignal.aborted || (found && !(error instanceof BlobPreconditionFailedError))) break;
      }
    }
    throw storageFailure('reserve assistant request');
  }

  async revoke(id: string, etag: string) {
    try {
      // Keep a tombstone longer than the draft can be approved so a retry
      // cannot restore the revoked link. The original payload is removed.
      await write(sharePath(id), { revoked: true }, { ttlDays: 1, ifMatch: etag });
      return true;
    } catch (error) {
      if (error instanceof BlobPreconditionFailedError) return false;
      throw storageFailure('revoke');
    }
  }
}
