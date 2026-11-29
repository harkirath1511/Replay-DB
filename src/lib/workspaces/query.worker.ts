import { openFixture } from './database';
import type { Workspace } from './model';
import { runViewerQuery, type QueryResult } from './viewer-query';

export type WorkerRequest =
  | { type: 'open'; workspace: Workspace }
  | { type: 'query'; sql: string };

export type WorkerReply =
  | { type: 'ready' }
  | { type: 'result'; result: QueryResult }
  | { type: 'error'; message: string };

let database: Awaited<ReturnType<typeof openFixture>> | undefined;
let expected: number;

self.addEventListener('message', async ({ data }: MessageEvent<WorkerRequest>) => {
  let reply: WorkerReply;
  if (data.type === 'open') {
    try {
      const { schema, rows, check } = data.workspace;
      database = await openFixture(schema, rows);
      expected = check.expected;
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
