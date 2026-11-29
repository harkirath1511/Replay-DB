import { db } from '../db/connection';
import { loadJoinDemo } from './join-demo';
import { buildTransactionFixture, type TransactionMetadata } from './transaction-fixture';
import { sourceTableKey, TRANSACTIONS_PER_PAGE, type TransactionPage, type TransactionSummary } from './transaction-model';

export function listWorkspaceTransactions(before?: string): TransactionPage {
  const summaries = new Map<string, TransactionSummary>();
  const cursor = before ? BigInt(before) : undefined;
  for (const event of db.getStandaloneEvents()) {
    if (cursor !== undefined && BigInt(event.transactionId) >= cursor) continue;
    const row = summaries.get(event.transactionId) ?? { id: event.transactionId, timestamp: event.recordedAt, tables: [], operations: 0 };
    if (!row.tables.includes(event.tableName) && row.tables.length < 10) row.tables.push(event.tableName);
    row.operations++;
    summaries.set(row.id, row);
  }
  const rows = [...summaries.values()].sort((a, b) => BigInt(a.id) > BigInt(b.id) ? -1 : 1);
  const transactions = rows.slice(0, TRANSACTIONS_PER_PAGE);
  return { transactions, next: rows.length > TRANSACTIONS_PER_PAGE ? transactions.at(-1)!.id : null };
}

const primaryKeys = new Map(['users', 'orders', 'accounts', 'inventory'].map((table) => [
  sourceTableKey({ schema: 'public', table }), ['id'],
]));

export async function prepareTransactionWorkspace(id: string) {
  const events = db.getStandaloneEvents().filter((event) => event.transactionId === id);
  const metadata: TransactionMetadata = {
    primaryKeys,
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
