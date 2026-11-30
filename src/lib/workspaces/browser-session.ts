import type { PublishedWorkspace, Snapshot } from './transaction-model';
import type { WorkerReply, WorkerRequest } from './query.worker';
import { workspaceQueryFixture, type QueryFixture } from './query-fixture';

export class BrowserWorkspaceSession {
  private worker = new Worker(new URL('./query.worker.ts', import.meta.url), { type: 'module' });
  private cancel?: (error: Error) => void;
  closed = false;

  open(workspace: PublishedWorkspace, snapshot: Snapshot = 'after') {
    return this.openFixture(workspaceQueryFixture(workspace, snapshot));
  }

  async openFixture(fixture: QueryFixture) {
    try {
      // A cold start downloads the PostgreSQL WASM and data before initialization.
      await this.send({ type: 'open', fixture }, 60_000, 'The browser database took too long to load. Try running again.');
    } catch (error) {
      this.close();
      throw error;
    }
  }

  async run(sql: string) {
    const reply = await this.send({ type: 'query', sql }, 3_000, 'The query exceeded 3 seconds. Simplify it and try again.');
    if (reply.type !== 'result') throw new Error('The browser did not receive a query result.');
    return reply.result;
  }

  close() {
    this.closed = true;
    this.cancel?.(new Error('The browser database session was closed.'));
    this.worker.terminate();
  }

  private send(request: WorkerRequest, timeout: number, timeoutMessage: string): Promise<WorkerReply> {
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer);
        this.worker.onmessage = null;
        this.worker.onerror = null;
        this.cancel = undefined;
      };
      const fail = (error: Error) => {
        cleanup();
        reject(error);
      };
      const timer = setTimeout(() => {
        fail(new Error(timeoutMessage));
        this.close();
      }, timeout);
      this.cancel = fail;
      this.worker.onmessage = ({ data }: MessageEvent<WorkerReply>) => {
        cleanup();
        if (data.type === 'error') reject(new Error(data.message));
        else resolve(data);
      };
      this.worker.onerror = (event) => {
        event.preventDefault();
        fail(new Error('The browser database stopped. Try running again.'));
        this.close();
      };
      try {
        this.worker.postMessage(request);
      } catch {
        fail(new Error('The browser database could not receive the query. Try running again.'));
        this.close();
      }
    });
  }
}
