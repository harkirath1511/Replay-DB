import { createHash, timingSafeEqual } from 'node:crypto';
import postgres from 'postgres';
import { db } from '../db/connection';
import type { ReplayEvent } from '../types/event';
import { loadJoinDemo } from './join-demo';
import { WorkspaceError } from './model';
import { buildTransactionFixture, type TransactionMetadata } from './transaction-fixture';
import {
  sourceTableKey, TRANSACTION_EVENT_LIMIT, TRANSACTIONS_PER_PAGE,
  type SourceTable, type TransactionPage, type TransactionSource, type TransactionSummary,
} from './transaction-model';

const MAX_SOURCE_CONSTRAINTS = 60;
const MAX_SOURCE_ROW_BYTES = 8_192;
const emptyMetadata = (): TransactionMetadata => ({ primaryKeys: new Map(), relationships: [] });

let live: ReturnType<typeof postgres> | undefined;

function liveClient(request: Request) {
  const key = process.env.REPLAYDB_TRANSACTION_AUTHOR_KEY;
  const url = process.env.REPLAYDB_WORKSPACE_LEDGER_URL;
  if (!key || key.length < 32 || !url) {
    throw new WorkspaceError('Live transaction sharing is unavailable. Configure the workspace ledger and team author key.', 503);
  }
  const provided = request.headers.get('Authorization')?.match(/^Bearer ([!-~]{32,256})$/)?.[1];
  const digest = (value: string) => createHash('sha256').update(value).digest();
  if (!provided || !timingSafeEqual(digest(provided), digest(key))) {
    throw new WorkspaceError('Enter the team author key to view live transactions.', 401);
  }
  return live ??= postgres(url, { max: 2, idle_timeout: 10, connect_timeout: 3, onnotice() {} });
}

async function limits(tx: postgres.TransactionSql) {
  await tx`SET LOCAL statement_timeout = '2s'`;
  await tx`SET LOCAL lock_timeout = '500ms'`;
}

function page(rows: TransactionSummary[]): TransactionPage {
  const transactions = rows.slice(0, TRANSACTIONS_PER_PAGE);
  return { transactions, next: rows.length > TRANSACTIONS_PER_PAGE ? transactions.at(-1)!.id : null };
}

export async function listWorkspaceTransactions(request: Request, source: TransactionSource, before?: string) {
  if (source === 'live') {
    const client = liveClient(request);
    const rows = await client.begin('read only', async (tx) => {
      await limits(tx);
      const where = before ? tx`WHERE transaction_id < ${before}::bigint` : tx``;
      return tx<(Omit<TransactionSummary, 'timestamp'> & { timestamp: Date })[]>`
        WITH recent AS (
          SELECT DISTINCT transaction_id FROM replaydb.replay_events
          ${where}
          ORDER BY transaction_id DESC LIMIT ${TRANSACTIONS_PER_PAGE + 1}
        )
        SELECT e.transaction_id::text AS id, MIN(e.recorded_at) AS timestamp,
          COUNT(*)::int AS operations,
          (array_agg(DISTINCT (e.table_schema || '.' || e.table_name) ORDER BY (e.table_schema || '.' || e.table_name)))[1:10] AS tables
        FROM recent JOIN replaydb.replay_events e USING (transaction_id)
        GROUP BY e.transaction_id ORDER BY e.transaction_id DESC`;
    });
    return page(rows.map((row) => ({ ...row, timestamp: row.timestamp.toISOString() })));
  }

  const summaries = new Map<string, TransactionSummary>();
  for (const event of db.getDemoEvents()) {
    if (before && BigInt(event.transactionId) >= BigInt(before)) continue;
    const row = summaries.get(event.transactionId) ?? { id: event.transactionId, timestamp: event.recordedAt, tables: [], operations: 0 };
    if (!row.tables.includes(event.tableName) && row.tables.length < 10) row.tables.push(event.tableName);
    row.operations++;
    summaries.set(row.id, row);
  }
  return page([...summaries.values()].sort((a, b) => BigInt(a.id) > BigInt(b.id) ? -1 : 1));
}

type Constraint = {
  kind: 'p' | 'f';
  leftSchema: string; leftTable: string; leftColumns: string[];
  rightSchema: string | null; rightTable: string | null; rightColumns: string[];
};

async function readTransaction(request: Request, id: string) {
  return liveClient(request).begin('isolation level repeatable read read only', async (tx) => {
    await limits(tx);
    const events = await tx<(ReplayEvent & { oversized: boolean })[]>`
      SELECT event_id::text AS "eventId", table_schema AS "tableSchema", table_name AS "tableName",
        record_pk AS "recordPk", operation_type AS "operationType",
        CASE WHEN octet_length(old_state::text) <= ${MAX_SOURCE_ROW_BYTES} THEN old_state END AS "oldState",
        CASE WHEN octet_length(new_state::text) <= ${MAX_SOURCE_ROW_BYTES} THEN new_state END AS "newState",
        (COALESCE(octet_length(old_state::text), 0) > ${MAX_SOURCE_ROW_BYTES}
          OR COALESCE(octet_length(new_state::text), 0) > ${MAX_SOURCE_ROW_BYTES}) AS oversized,
        CASE WHEN octet_length(client_query) <= 8192 THEN client_query END AS "clientQuery"
      FROM replaydb.replay_events WHERE transaction_id = ${id}::bigint
      ORDER BY event_id LIMIT ${TRANSACTION_EVENT_LIMIT + 1}`;
    if (events.some((event) => event.oversized)) throw new WorkspaceError('A captured row is too large to create a bounded replay.', 422);
    if (events.length > TRANSACTION_EVENT_LIMIT) throw new WorkspaceError(`Choose a transaction with at most ${TRANSACTION_EVENT_LIMIT} captured changes.`, 422);
    const metadata = emptyMetadata();
    if (!events.length) return { events, metadata };
    const touched = [...new Map(events.map(({ tableSchema, tableName }): [string, SourceTable] => {
      const source = { schema: tableSchema, table: tableName };
      return [sourceTableKey(source), source];
    })).values()];
    const constraints = await tx<Constraint[]>`
      WITH touched AS (
        SELECT t.oid FROM jsonb_to_recordset(${tx.json(touched)}::jsonb) AS wanted(schema text, "table" text)
        JOIN pg_catalog.pg_namespace n ON n.nspname = wanted.schema
        JOIN pg_catalog.pg_class t ON t.relnamespace = n.oid AND t.relname = wanted."table"
      )
      SELECT c.contype AS kind, ln.nspname AS "leftSchema", l.relname AS "leftTable",
        ARRAY(SELECT a.attname::text FROM unnest(c.conkey) WITH ORDINALITY AS k(num, ord)
          JOIN pg_catalog.pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.num ORDER BY k.ord) AS "leftColumns",
        rn.nspname AS "rightSchema", r.relname AS "rightTable",
        ARRAY(SELECT a.attname::text FROM unnest(c.confkey) WITH ORDINALITY AS k(num, ord)
          JOIN pg_catalog.pg_attribute a ON a.attrelid = c.confrelid AND a.attnum = k.num ORDER BY k.ord) AS "rightColumns"
      FROM pg_catalog.pg_constraint c
      JOIN pg_catalog.pg_class l ON l.oid = c.conrelid
      JOIN pg_catalog.pg_namespace ln ON ln.oid = l.relnamespace
      LEFT JOIN pg_catalog.pg_class r ON r.oid = c.confrelid
      LEFT JOIN pg_catalog.pg_namespace rn ON rn.oid = r.relnamespace
      WHERE (c.contype IN ('p','f') AND c.conrelid IN (SELECT oid FROM touched))
        OR (c.contype = 'f' AND c.confrelid IN (SELECT oid FROM touched))
      ORDER BY c.conrelid IN (SELECT oid FROM touched) DESC, c.oid LIMIT ${MAX_SOURCE_CONSTRAINTS + 1}`;
    metadata.incomplete = constraints.length > MAX_SOURCE_CONSTRAINTS;
    for (const row of constraints.slice(0, MAX_SOURCE_CONSTRAINTS)) {
      const left = { schema: row.leftSchema, table: row.leftTable };
      if (row.kind === 'p') metadata.primaryKeys.set(sourceTableKey(left), row.leftColumns);
      else if (row.leftColumns.length === 1 && row.rightColumns.length === 1 && row.rightSchema && row.rightTable) {
        metadata.relationships.push({
          kind: 'foreign-key', left: { ...left, column: row.leftColumns[0] },
          right: { schema: row.rightSchema, table: row.rightTable, column: row.rightColumns[0] },
        });
      } else metadata.incomplete = true;
    }
    return { events, metadata };
  });
}

const demoMetadata = emptyMetadata();
for (const table of ['users', 'orders', 'accounts', 'inventory']) {
  demoMetadata.primaryKeys.set(sourceTableKey({ schema: 'public', table }), ['id']);
}

export async function prepareTransactionWorkspace(request: Request, source: TransactionSource, id: string) {
  if (source === 'live') {
    const { events, metadata } = await readTransaction(request, id);
    return buildTransactionFixture(events, metadata);
  }

  const events = db.getDemoEvents().filter((event) => event.transactionId === id);
  const metadata: TransactionMetadata = {
    ...demoMetadata,
    relationships: ['orders', 'accounts'].filter((table) => events.some((event) => event.tableName === table)).map((table) => ({
      kind: 'foreign-key', left: { schema: 'public', table, column: 'user_id' },
      right: { schema: 'public', table: 'users', column: 'id' },
    })),
  };
  if (db.getDemoIncidentId() !== id) return buildTransactionFixture(events, metadata);

  const incident = await loadJoinDemo();
  const namedTables = new Set(incident.tables.map((table) => table.name));
  const sideEffects = buildTransactionFixture(events.filter((event) => !namedTables.has(event.tableName)), metadata);
  return {
    ...incident,
    tables: [...incident.tables, ...sideEffects.tables],
    relationships: [...incident.relationships, ...sideEffects.relationships],
    changes: [...sideEffects.changes, ...incident.changes],
  };
}
