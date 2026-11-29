import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { WorkspaceError } from './model';
import type { PublishedWorkspace } from './transaction-model';

const tokenPattern = /^[a-zA-Z0-9_-]{32}$/;
export const newToken = () => randomBytes(24).toString('base64url');
const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');
type StoredWorkspace = { workspace: PublishedWorkspace; ownerHash: string };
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

  constructor(directory = process.env.REPLAYDB_WORKSPACE_DIR) {
    this.directories = workspaceDirectories(directory);
  }

  async publish(workspace: PublishedWorkspace) {
    const id = newToken();
    const ownerToken = newToken();
    const record = JSON.stringify({ workspace, ownerHash: tokenHash(ownerToken) } satisfies StoredWorkspace);
    for (const directory of this.directories) {
      const temp = join(directory, `.${newToken()}.tmp`);
      try {
        await mkdir(directory, { recursive: true, mode: 0o700 });
        await writeFile(temp, record, { flag: 'wx', mode: 0o600, flush: true });
        // Readers can only see the completed, immutable document.
        await rename(temp, join(directory, `${id}.json`));
        return { id, ownerToken };
      } catch (error) {
        if (!unavailableCodes.has(errorCode(error))) throw error;
      } finally {
        await unlink(temp).catch(() => {});
      }
    }
    throw new WorkspaceError('ReplayDB could not save this workspace. Set REPLAYDB_WORKSPACE_DIR to a writable folder and try publishing again.', 503);
  }

  async get(id: string) {
    return (await this.read(id))?.record.workspace ?? null;
  }

  async revoke(id: string, ownerToken: string) {
    if (!tokenPattern.test(ownerToken)) return false;
    const found = await this.read(id);
    if (!found || !timingSafeEqual(Buffer.from(found.record.ownerHash), Buffer.from(tokenHash(ownerToken)))) return false;
    try {
      await unlink(found.path);
      return true;
    } catch (error) {
      if (errorCode(error) === 'ENOENT') return false;
      throw error;
    }
  }

  private async read(id: string) {
    if (!tokenPattern.test(id)) return null;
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
