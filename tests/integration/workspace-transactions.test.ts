import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { db } from '@/lib/db/connection';
import type { ReplayEvent } from '@/lib/types/event';
import { loadJoinDemo } from '@/lib/workspaces/join-demo';
import { openTransactionFixture } from '@/lib/workspaces/transaction-database';
import { buildTransactionFixture } from '@/lib/workspaces/transaction-fixture';
import { sourceTableKey } from '@/lib/workspaces/transaction-model';
import { runViewerQuery } from '@/lib/workspaces/viewer-query';

let post: typeof import('@/app/api/v1/workspaces/route').POST;
let get: typeof import('@/app/api/v1/workspaces/[id]/route').GET;
let directory: string;

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'replaydb-transaction-workspaces-'));
  vi.stubEnv('REPLAYDB_WORKSPACE_DIR', directory);
  vi.stubEnv('REPLAYDB_WORKSPACE_LEDGER_URL', 'postgres://test@127.0.0.1:1/test');
  vi.stubEnv('REPLAYDB_TRANSACTION_AUTHOR_KEY', 'a'.repeat(48));
  post = (await import('@/app/api/v1/workspaces/route')).POST;
  get = (await import('@/app/api/v1/workspaces/[id]/route')).GET;
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await rm(directory, { recursive: true, force: true });
});

const request = (body: unknown) => new Request('http://localhost/api/v1/workspaces', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});

it('preserves snapshot changes and relationships while replacing identifiers, values, and SQL', async () => {
  const schema = 'secret_account';
  const parent = { schema, table: 'private_customers' };
  const child = { schema, table: 'private_orders' };
  const base: ReplayEvent = {
    eventId: '90101', transactionId: '98765432', tableSchema: schema, tableName: parent.table, recordPk: '7',
    operationType: 'UPDATE', oldState: { id: 7, email: 'private@example.org', note: null },
    newState: { id: 7, email: 'updated@example.org', note: null }, diffState: null,
    recordedAt: '2025-05-03T14:59:00.000Z', dbUser: 'internal_service',
    clientQuery: `UPDATE private_customers AS u SET email = 'updated@example.org'
      FROM private_orders AS o JOIN private_customers AS c ON o.customer_id = c.id
      WHERE c.id = u.id; -- secret comment`,
  };
  const workspace = buildTransactionFixture([base, {
    ...base, eventId: '90102', tableName: child.table, operationType: 'INSERT', recordPk: '88', oldState: null,
    newState: { id: 88, customer_id: 7, label: 'card-plaintext' },
  }, {
    ...base, eventId: '90103', operationType: 'DELETE', recordPk: '8',
    oldState: { id: 8, email: 'deleted@example.org', note: null }, newState: null,
  }], {
    primaryKeys: new Map([[sourceTableKey(parent), ['id']], [sourceTableKey(child), ['id']]]),
    relationships: [{ left: { ...child, column: 'customer_id' }, right: { ...parent, column: 'id' }, kind: 'foreign-key' }],
  });
  expect(workspace.verification.kind).toBe('transaction-replay');
  expect(workspace.relationships.map(({ kind }) => kind)).toEqual(['foreign-key', 'captured-join']);
  expect(workspace.tables[0].before).toHaveLength(2);
  expect(workspace.tables[0].after).toHaveLength(1);
  expect(workspace.tables[0].after[0][0]).toBe(workspace.tables[1].after[0][1]);
  expect(workspace.tables[0].before[0][1]).not.toBe(workspace.tables[0].after[0][1]);
  expect(workspace.tables[0].after[0][2]).toBeNull();
  expect(JSON.stringify(workspace)).not.toMatch(/private|example\.org|card-plaintext|90101|98765432|internal_service|secret comment/);
  const after = await openTransactionFixture(workspace, 'after');
  try {
    expect((await runViewerQuery(after, workspace.query)).rows).toHaveLength(1);
  } finally {
    await after.close();
  }
}, 25_000);

it('runs the recorded demo settlement join before and after the retry and verifies the fix', async () => {
  const workspace = await loadJoinDemo();
  expect(workspace.verification).toEqual({ kind: 'verified-demo-join', expected: 1_000, actual: 2_000, corrected: 1_000 });
  expect(workspace.query.match(/\bJOIN\b/g)).toHaveLength(2);
  const before = await openTransactionFixture(workspace, 'before');
  const after = await openTransactionFixture(workspace, 'after');
  try {
    expect((await runViewerQuery(before, workspace.query, 1_000)).rows).toEqual([['1000']]);
    expect((await runViewerQuery(after, workspace.query, 1_000)).rows).toEqual([['2000']]);
    expect((await runViewerQuery(after, workspace.correctedQuery!, 1_000)).matches).toBe(true);
    expect((await runViewerQuery(after, 'SELECT total FROM settlement_rollups')).rows).toEqual([['2000']]);
  } finally {
    await Promise.all([before.close(), after.close()]);
  }
}, 30_000);

it('creates and labels join examples for read-only inputs missing from the capture', () => {
  const event: ReplayEvent = {
    eventId: '90101', transactionId: '98765432', tableSchema: 'private_schema', tableName: 'private_rollup', recordPk: '1',
    operationType: 'UPDATE', oldState: { id: 1, total: 15 }, newState: { id: 1, total: 30 }, diffState: null,
    recordedAt: '2025-05-03T14:59:00.000Z', dbUser: 'internal_service',
    clientQuery: 'UPDATE private_rollup SET total = (SELECT SUM(o.amount) FROM private_orders AS o JOIN private_attempts AS a ON o.id = a.order_id);',
  };
  const workspace = buildTransactionFixture([event], { relationships: [], primaryKeys: new Map() });
  expect(workspace.relationships).toHaveLength(1);
  expect(workspace.query).toContain('LEFT JOIN');
  expect(workspace.tables[1].after[0][0]).toBe(workspace.tables[2].after[0][0]);
  expect(workspace.limitations).toContain('Illustrative join rows were added for tables whose data was outside the captured changes.');
  expect(workspace.verification.kind).toBe('transaction-replay');
});

it('lists existing transactions, guards live reads, and publishes the approved joined incident', async () => {
  db.seedInitialDemoData();
  const injected = await db.injectBugScenario();
  expect(injected.injectedEvents.some((event) => event.tableName === 'settlement_rollups' && event.newState?.total === 2_000)).toBe(true);
  const list = await post(request({ action: 'list-transactions', source: 'demo' }));
  expect((await list.json()).transactions).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: '100', operations: 2 }),
    expect.objectContaining({ id: '402', operations: 4 }),
  ]));
  const older = await post(request({ action: 'list-transactions', source: 'demo', before: '402' }));
  expect((await older.json()).transactions.every(({ id }: { id: string }) => Number(id) < 402)).toBe(true);
  expect((await post(request({ action: 'list-transactions', source: 'live' }))).status).toBe(401);
  expect((await post(request({ action: 'preview-transaction', source: 'live', id: '402' }))).status).toBe(401);
  expect((await post(request({ action: 'preview-transaction', source: 'demo', id: 'broken' }))).status).toBe(400);
  const preview = await post(request({ action: 'preview-transaction', source: 'demo', id: '402' }));
  expect(preview.status).toBe(200);
  const { workspace, previewToken } = await preview.json();
  expect(workspace.verification.kind).toBe('verified-demo-join');
  expect(workspace.changes).toHaveLength(4);
  expect((await post(request({ action: 'publish', previewToken, approved: false }))).status).toBe(403);
  const publish = await post(request({ action: 'publish', previewToken, approved: true }));
  expect(publish.status).toBe(201);
  const { id } = await publish.json();
  const retrieved = await get(new Request(`http://localhost/api/v1/workspaces/${id}`), { params: Promise.resolve({ id }) });
  expect(await retrieved.json()).toEqual(workspace);
  db.seedInitialDemoData();
}, 20_000);
