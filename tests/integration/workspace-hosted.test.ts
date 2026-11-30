import { BlobPreconditionFailedError, get, put } from '@vercel/blob';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WorkspacePublication } from '@/lib/workspaces/publication';
import { newToken, WorkspaceStore } from '@/lib/workspaces/store';
import { prepareTransactionWorkspace } from '@/lib/workspaces/transaction-source';

vi.mock('@vercel/blob', async (original) => ({
  ...await original<typeof import('@vercel/blob')>(),
  get: vi.fn(),
  put: vi.fn(),
}));

const objects = new Map<string, { body: string; etag: string }>();
let sequence = 0;
let losePublishedResponse = false;

beforeEach(() => {
  vi.stubEnv('VERCEL', '1');
  vi.stubEnv('BLOB_READ_WRITE_TOKEN', undefined);
  vi.stubEnv('BLOB_STORE_ID', 'store_test');
  vi.mocked(get).mockImplementation(async (path) => {
    const object = objects.get(path);
    return object ? {
      statusCode: 200, stream: new Response(object.body).body!, blob: { etag: object.etag },
    } as Awaited<ReturnType<typeof get>> : null;
  });
  vi.mocked(put).mockImplementation(async (path, body, options) => {
    const previous = objects.get(path);
    if (options?.ifMatch && previous?.etag !== options.ifMatch) throw new BlobPreconditionFailedError();
    if (previous && !options?.allowOverwrite) throw new Error('Object already exists');
    const etag = String(++sequence);
    objects.set(path, { body: String(body), etag });
    if (losePublishedResponse && path.startsWith('replaydb/published/')) {
      losePublishedResponse = false;
      throw new Error('Response lost after writing');
    }
    return { etag } as Awaited<ReturnType<typeof put>>;
  });
});

afterEach(() => {
  objects.clear();
  losePublishedResponse = false;
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  vi.useRealTimers();
});

it('fails before generating a preview if a Vercel deployment has no durable storage', async () => {
  vi.stubEnv('BLOB_STORE_ID', undefined);
  const generate = vi.fn(() => prepareTransactionWorkspace('112'));
  await expect(new WorkspacePublication().prepare(generate)).rejects.toMatchObject({
    status: 503, message: expect.stringContaining('private Blob store'),
  });
  expect(generate).not.toHaveBeenCalled();
});

it('publishes between instances, recovers a lost response, and revokes without stale cache reads', async () => {
  const author = new WorkspacePublication();
  const publisher = new WorkspacePublication();
  const { previewToken, workspace } = await author.prepare(() => prepareTransactionWorkspace('112'));
  expect(put).toHaveBeenCalledWith(expect.stringContaining('replaydb/previews/'), expect.any(String), expect.objectContaining({ access: 'private', ttlDays: 1 }));
  expect(workspace.version).toBe(2);
  expect([...objects.keys()].some((path) => path.includes('/published/'))).toBe(false);
  await expect(publisher.publish(previewToken, false)).rejects.toMatchObject({ status: 403 });
  await expect(publisher.publish('../' + 'a'.repeat(29), true)).rejects.toMatchObject({ status: 403 });

  losePublishedResponse = true;
  const [link, retry] = await Promise.all([publisher.publish(previewToken, true), new WorkspacePublication().publish(previewToken, true)]);
  expect(retry).toEqual(link);
  expect([...objects.values()].every(({ body }) => !body.includes(link.ownerToken))).toBe(true);
  expect(await new WorkspaceStore().get(link.id)).toEqual(workspace);
  expect(await new WorkspaceStore().revoke(link.id, newToken())).toBe(false);
  expect(await new WorkspaceStore().revoke(link.id, link.ownerToken)).toBe(true);
  expect(await new WorkspaceStore().get(link.id)).toBeNull();
  expect(get).toHaveBeenCalledWith(expect.stringContaining('replaydb/published/'), expect.objectContaining({ access: 'private', useCache: false }));
  await expect(new WorkspacePublication().publish(previewToken, true)).rejects.toMatchObject({ status: 410 });
});

it('requires a fresh approval after the hosted preview expires', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const { previewToken } = await new WorkspacePublication().prepare(() => prepareTransactionWorkspace('112'));
  vi.setSystemTime(Date.now() + 16 * 60_000);
  await expect(new WorkspacePublication().publish(previewToken, true)).rejects.toMatchObject({ status: 403 });
  expect([...objects.keys()].some((path) => path.includes('/published/'))).toBe(false);
});

it('shares assistant limits across hosted instances without racing overwrites', async () => {
  const id = newToken();
  const reservations = await Promise.all(Array.from({ length: 3 }, () => (
    new WorkspaceStore().hosted!.reserveAssistantRequest(id, 1, AbortSignal.timeout(5_000))
  )));
  expect(reservations.filter(Boolean)).toHaveLength(3);
  for (let i = 3; i < 6; i++) {
    expect(await new WorkspaceStore().hosted!.reserveAssistantRequest(id, 1, AbortSignal.timeout(5_000))).toBe(true);
  }
  expect(await new WorkspaceStore().hosted!.reserveAssistantRequest(id, 1, AbortSignal.timeout(5_000))).toBe(false);
  for (let i = 0; i < 6; i++) {
    expect(await new WorkspaceStore().hosted!.reserveAssistantRequest(newToken(), 1, AbortSignal.timeout(5_000))).toBe(true);
  }
  expect(await new WorkspaceStore().hosted!.reserveAssistantRequest(newToken(), 1, AbortSignal.timeout(5_000))).toBe(false);
  expect(await new WorkspaceStore().hosted!.reserveAssistantRequest(id, 2, AbortSignal.timeout(5_000))).toBe(true);
});
