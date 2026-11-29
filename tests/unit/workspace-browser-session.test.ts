import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BrowserWorkspaceSession } from '@/lib/workspaces/browser-session';
import { demoInput, type Workspace } from '@/lib/workspaces/model';
import type { WorkerReply } from '@/lib/workspaces/query.worker';

const workspace: Workspace = {
  version: 1,
  title: demoInput.title,
  description: demoInput.description,
  schema: demoInput.schema,
  query: demoInput.query,
  rows: { parent: { key: 1, amount: 1_000 }, children: [] },
  check: { kind: 'sum-parent-once', expected: 1_000 },
  verification: { kind: 'generated', actual: 2_000, singleChildActual: 1_000 },
};

let worker: TestWorker;

class TestWorker {
  onmessage: ((event: MessageEvent<WorkerReply>) => void) | null = null;
  postMessage = vi.fn();
  terminate = vi.fn();

  constructor() {
    worker = this;
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('Worker', TestWorker);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('allows a slow cold start while enforcing the query execution deadline', async () => {
  const session = new BrowserWorkspaceSession();
  const opening = session.open(workspace);
  void opening.catch(() => {});
  await vi.advanceTimersByTimeAsync(25_000);
  expect(worker.terminate).not.toHaveBeenCalled();
  worker.onmessage?.(new MessageEvent<WorkerReply>('message', { data: { type: 'ready' } }));
  await opening;

  const running = expect(session.run(workspace.query)).rejects.toThrow('exceeded 3 seconds');
  await vi.advanceTimersByTimeAsync(3_000);
  await running;
  expect(session.closed).toBe(true);
});

it('still closes a worker that never initializes', async () => {
  const session = new BrowserWorkspaceSession();
  const opening = expect(session.open(workspace)).rejects.toThrow('took too long to load');
  await vi.advanceTimersByTimeAsync(60_000);
  await opening;
  expect(session.closed).toBe(true);
  expect(worker.terminate).toHaveBeenCalled();
});
