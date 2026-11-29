import { mkdir, mkdtemp, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WorkspacePublication } from '@/lib/workspaces/publication';
import { WorkspaceStore } from '@/lib/workspaces/store';
import { prepareTransactionWorkspace } from '@/lib/workspaces/transaction-source';

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'replaydb-workspace-storage-'));
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

it('publishes to persistent user storage and keeps the link readable after the project folder recovers', async () => {
  const primary = join(root, '.replaydb-workspaces');
  await writeFile(primary, 'obstructed workspace directory');
  vi.stubEnv('REPLAYDB_WORKSPACE_DIR', undefined);
  vi.stubEnv(process.platform === 'win32' ? 'LOCALAPPDATA' : 'XDG_DATA_HOME', join(root, 'app-data'));
  const newStore = () => {
    const cwd = vi.spyOn(process, 'cwd').mockReturnValue(root);
    try {
      return new WorkspaceStore();
    } finally {
      cwd.mockRestore();
    }
  };

  const workspace = await prepareTransactionWorkspace('112');
  const { id, ownerToken } = await newStore().publish(workspace);
  expect(await newStore().get(id)).toEqual(workspace);
  await unlink(primary);
  await mkdir(primary);
  expect(await newStore().get(id)).toEqual(workspace);
  expect(await newStore().revoke(id, ownerToken)).toBe(true);
  expect(await newStore().get(id)).toBeNull();
});

it('explains a blocked configured directory and lets the approved preview be retried', async () => {
  const blocked = join(root, 'workspace-data');
  await writeFile(blocked, 'obstructed workspace directory');
  const store = new WorkspaceStore(blocked);
  const publication = new WorkspacePublication(store);
  const { workspace, previewToken } = await publication.prepare(() => prepareTransactionWorkspace('112'));
  await expect(publication.publish(previewToken, true)).rejects.toMatchObject({
    status: 503,
    message: expect.stringContaining('writable folder'),
  });
  await unlink(blocked);
  const { id } = await publication.publish(previewToken, true);
  expect(await store.get(id)).toEqual(workspace);
});
