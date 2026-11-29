import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { PublishedWorkspace } from './transaction-model';

const tokenPattern = /^[a-zA-Z0-9_-]{32}$/;
export const newToken = () => randomBytes(24).toString('base64url');
const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');
type StoredWorkspace = { workspace: PublishedWorkspace; ownerHash: string };

export class WorkspaceStore {
  constructor(private directory = resolve(process.env.REPLAYDB_WORKSPACE_DIR || '.replaydb-workspaces')) {}

  async publish(workspace: PublishedWorkspace) {
    const id = newToken();
    const ownerToken = newToken();
    const record: StoredWorkspace = { workspace, ownerHash: tokenHash(ownerToken) };
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const temp = join(this.directory, `.${newToken()}.tmp`);
    try {
      await writeFile(temp, JSON.stringify(record), { flag: 'wx', mode: 0o600, flush: true });
      // Readers can only see the completed, immutable document.
      await rename(temp, this.path(id));
    } finally {
      await unlink(temp).catch(() => {});
    }
    return { id, ownerToken };
  }

  async get(id: string) {
    return (await this.read(id))?.workspace ?? null;
  }

  async revoke(id: string, ownerToken: string) {
    if (!tokenPattern.test(ownerToken)) return false;
    const record = await this.read(id);
    if (!record || !timingSafeEqual(Buffer.from(record.ownerHash), Buffer.from(tokenHash(ownerToken)))) return false;
    try {
      await unlink(this.path(id));
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
      throw error;
    }
  }

  private path(id: string) {
    return join(this.directory, `${id}.json`);
  }

  private async read(id: string): Promise<StoredWorkspace | null> {
    if (!tokenPattern.test(id)) return null;
    try {
      return JSON.parse(await readFile(this.path(id), 'utf8')) as StoredWorkspace;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  }
}
