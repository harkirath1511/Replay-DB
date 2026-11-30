import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { BlobWorkspaceStore, type StoredWorkspace, type WorkspaceLink } from './blob-store';
import { WorkspaceError } from './model';
import type { PublishedWorkspace } from './transaction-model';

export const workspaceTokenPattern = /^[a-zA-Z0-9_-]{32}$/;
export const newToken = () => randomBytes(24).toString('base64url');
const newWorkspaceLink = (): WorkspaceLink => ({ id: newToken(), ownerToken: newToken() });
const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');
const unavailableCodes = new Set(['EACCES', 'EPERM', 'EROFS', 'ENOTDIR', 'EISDIR', 'EEXIST', 'ENOSPC', 'EDQUOT', 'EBUSY']);
const errorCode = (error: unknown) => (error as NodeJS.ErrnoException)?.code ?? '';

function workspaceDirectories(configured?: string) {
  if (configured) return [resolve(configured)];

  const projectDirectory = resolve('.replaydb-workspaces');
  const dataRoot = process.platform === 'win32'
    ? process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local')
    : process.env.XDG_DATA_HOME || (process.platform === 'darwin'
      ? join(homedir(), 'Library', 'Application Support')
      : join(homedir(), '.local', 'share'));
  // Each checkout gets its own persistent fallback. Older links are still
  // resolved in both places if the project directory becomes writable again.
  const projectKey = tokenHash(process.platform === 'win32' ? projectDirectory.toLowerCase() : projectDirectory).slice(0, 24);
  return [projectDirectory, resolve(dataRoot, 'ReplayDB', 'workspaces', projectKey)];
}

export class WorkspaceStore {
  private readonly directories: string[];
  private readonly requiresBlob: boolean;
  readonly hosted?: BlobWorkspaceStore;

  constructor(directory?: string) {
    this.requiresBlob = !directory && process.env.VERCEL === '1';
    if (!directory && (process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID)) {
      this.hosted = new BlobWorkspaceStore();
    }
    this.directories = this.requiresBlob || this.hosted ? [] : workspaceDirectories(directory ?? process.env.REPLAYDB_WORKSPACE_DIR);
  }

  assertConfigured() {
    if (this.requiresBlob && !this.hosted) {
      throw new WorkspaceError('Workspace publishing on Vercel requires a connected private Blob store.', 503);
    }
  }

  async publish(workspace: PublishedWorkspace, link = newWorkspaceLink()) {
    this.assertConfigured();
    const { id, ownerToken } = link;
    const record = { workspace, ownerHash: tokenHash(ownerToken) };
    if (this.hosted) {
      await this.hosted.publish(id, record);
      return link;
    }
    const body = JSON.stringify(record);
    for (const directory of this.directories) {
      const temp = join(directory, `.${newToken()}.tmp`);
      try {
        await mkdir(directory, { recursive: true, mode: 0o700 });
        await writeFile(temp, body, { flag: 'wx', mode: 0o600, flush: true });
        // Readers can only see the completed, immutable document.
        await rename(temp, join(directory, `${id}.json`));
        return link;
      } catch (error) {
        if (!unavailableCodes.has(errorCode(error))) throw error;
      } finally {
        await unlink(temp).catch(() => {});
      }
    }
    throw new WorkspaceError('ReplayDB could not save this workspace. Set REPLAYDB_WORKSPACE_DIR to a writable folder and try publishing again.', 503);
  }

  async get(id: string) {
    if (!workspaceTokenPattern.test(id)) return null;
    this.assertConfigured();
    if (this.hosted) return (await this.hosted.getPublished(id))?.record.workspace ?? null;
    return (await this.read(id))?.record.workspace ?? null;
  }

  async getOwned(id: string, ownerToken: string) {
    if (!workspaceTokenPattern.test(id) || !workspaceTokenPattern.test(ownerToken)) return null;
    this.assertConfigured();
    const found = this.hosted ? await this.hosted.getPublished(id) : await this.read(id);
    return found && ownsWorkspace(found.record, ownerToken) ? found.record.workspace : null;
  }

  async revoke(id: string, ownerToken: string) {
    if (!workspaceTokenPattern.test(id) || !workspaceTokenPattern.test(ownerToken)) return false;
    this.assertConfigured();
    if (this.hosted) {
      const found = await this.hosted.getPublished(id);
      return found && ownsWorkspace(found.record, ownerToken) ? this.hosted.revoke(id, found.etag) : false;
    }
    const found = await this.read(id);
    if (!found || !ownsWorkspace(found.record, ownerToken)) return false;
    try {
      await unlink(found.path);
      return true;
    } catch (error) {
      if (errorCode(error) === 'ENOENT') return false;
      throw error;
    }
  }

  private async read(id: string) {
    let inaccessible = 0;
    for (const directory of this.directories) {
      const path = join(directory, `${id}.json`);
      try {
        return { path, record: JSON.parse(await readFile(path, 'utf8')) as StoredWorkspace };
      } catch (error) {
        const code = errorCode(error);
        if (code === 'ENOENT') continue;
        if (!unavailableCodes.has(code)) throw error;
        inaccessible++;
      }
    }
    if (inaccessible === this.directories.length) throw new WorkspaceError('Workspace storage is unavailable. Try opening the link again shortly.', 503);
    return null;
  }
}

function ownsWorkspace(record: StoredWorkspace, ownerToken: string) {
  const expected = Buffer.from(record.ownerHash);
  const provided = Buffer.from(tokenHash(ownerToken));
  return expected.length === provided.length && timingSafeEqual(expected, provided);
}
