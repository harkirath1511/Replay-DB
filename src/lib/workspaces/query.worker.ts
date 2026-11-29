import { openFixture } from './database';
import { openTransactionFixture } from './transaction-database';
import type { PublishedWorkspace, Snapshot } from './transaction-model';
import { runViewerQuery, type QueryResult } from './viewer-query';

export type WorkerRequest =
  | { type: 'open'; workspace: PublishedWorkspace; snapshot: Snapshot }
  | { type: 'query'; sql: string };

export type WorkerReply =
  | { type: 'ready' }
  | { type: 'result'; result: QueryResult }
  | { type: 'error'; message: string };

let database: Awaited<ReturnType<typeof openFixture>> | undefined;
let expected: number | undefined;

self.addEventListener('message', async ({ data }: MessageEvent<WorkerRequest>) => {
  let reply: WorkerReply;
  if (data.type === 'open') {
    try {
      const { workspace, snapshot } = data;
      if (workspace.version === 1) {
        database = await openFixture(workspace.schema, workspace.rows);
        expected = workspace.check.expected;
      } else {
        database = await openTransactionFixture(workspace, snapshot);
        expected = workspace.verification.kind === 'verified-demo-join' ? workspace.verification.expected : undefined;
      }
      reply = { type: 'ready' };
    } catch {
      reply = { type: 'error', message: 'The browser database could not initialize. Reset and try again.' };
    }
  } else if (database) {
    try {
      reply = { type: 'result', result: await runViewerQuery(database, data.sql, expected) };
    } catch (error) {
      // These errors stay in the author or recipient's browser.
      reply = { type: 'error', message: error instanceof Error ? error.message : 'PostgreSQL could not run the query.' };
    }
  } else {
    reply = { type: 'error', message: 'The browser database is unavailable. Reset and try again.' };
  }
  self.postMessage(reply);
});
