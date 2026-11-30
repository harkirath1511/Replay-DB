import { openFixture } from './database';
import { openTransactionFixture } from './transaction-database';
import type { QueryFixture } from './query-fixture';
import { runViewerQuery, type QueryResult } from './viewer-query';

export type WorkerRequest =
  | { type: 'open'; fixture: QueryFixture }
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
      const { fixture } = data;
      database = fixture.kind === 'aggregate'
        ? await openFixture(fixture.schema, fixture.rows)
        : await openTransactionFixture(fixture, fixture.snapshot);
      expected = fixture.expected;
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
