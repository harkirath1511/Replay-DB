import { openTransactionFixture } from './transaction-database';
import type { FixtureValue, TransactionColumn, TransactionTable, TransactionWorkspace } from './transaction-model';

export const JOIN_DEMO_TABLE = 'settlement_rollups';
export const joinDemoQuery = `SELECT SUM(o.amount) AS total
FROM settlement_orders o
JOIN settlement_attempts a ON a.order_id = o.id
JOIN settlement_merchants m ON m.id = o.merchant_id
WHERE m.active = TRUE AND o.state = 'ready'
  AND EXISTS (
    SELECT 1 FROM settlement_attempts paid
    WHERE paid.order_id = o.id AND paid.status = 'captured'
  );`;

const correction = `SELECT SUM(o.amount) AS total
FROM settlement_orders o
JOIN settlement_merchants m ON m.id = o.merchant_id
WHERE m.active = TRUE AND o.state = 'ready'
  AND EXISTS (
    SELECT 1 FROM settlement_attempts paid
    WHERE paid.order_id = o.id AND paid.status = 'captured'
  );`;

function table(name: string, columns: [string, TransactionColumn['type']][], before: FixtureValue[][], after = before): TransactionTable {
  return { name, columns: columns.map(([name, type]) => ({ name, type })), before, after };
}

async function executeIncident(): Promise<TransactionWorkspace> {
  const merchants = table('settlement_merchants', [['id', 'integer'], ['active', 'boolean']], [[11, true], [12, false]]);
  const orders = table('settlement_orders', [['id', 'integer'], ['merchant_id', 'integer'], ['amount', 'integer'], ['state', 'text']],
    [[301, 11, 1_000, 'ready'], [302, 12, 750, 'ready'], [303, 11, 600, 'pending']]);
  const attempts = table('settlement_attempts', [['id', 'integer'], ['order_id', 'integer'], ['status', 'text']],
    [[401, 301, 'captured'], [404, 302, 'captured'], [405, 303, 'captured']]);
  const rollups = table(JOIN_DEMO_TABLE, [['id', 'integer'], ['total', 'integer']], [[501, 1_000]]);
  const tables = [merchants, orders, attempts, rollups];
  const retry = [402, 301, 'failed'];
  const db = await openTransactionFixture({ tables }, 'before');
  let actual: number;
  let corrected: number;
  let before: number;
  try {
    before = Number((await db.query<{ total: string }>(joinDemoQuery)).rows[0].total);
    [actual, corrected] = await db.transaction(async (tx) => {
      await tx.query('INSERT INTO settlement_attempts VALUES ($1, $2, $3)', retry);
      const report = await tx.query<{ total: number }>(`UPDATE settlement_rollups SET total = (${joinDemoQuery.slice(0, -1)}) WHERE id = $1 RETURNING total`, [501]);
      const fixed = await tx.query<{ total: string }>(correction);
      return [Number(report.rows[0].total), Number(fixed.rows[0].total)];
    });
  } finally {
    await db.close();
  }
  if (before !== 1_000 || actual !== 2_000 || corrected !== before) throw new Error('Settlement demo did not reproduce the expected result.');

  attempts.after = [...attempts.before, retry];
  rollups.after = [[501, actual]];
  return {
    version: 2,
    title: 'A payment retry doubles a merchant settlement',
    description: 'A captured order belongs to an active merchant and is ready to settle. The batch records a failed retry, then recomputes the stored rollup by joining orders to every payment attempt. Both attempts count toward the same order. The inactive merchant and pending order are excluded.',
    tables,
    relationships: [
      { left: { table: attempts.name, column: 'order_id' }, right: { table: orders.name, column: 'id' }, kind: 'captured-join' },
      { left: { table: orders.name, column: 'merchant_id' }, right: { table: merchants.name, column: 'id' }, kind: 'captured-join' },
    ],
    changes: [
      { table: attempts.name, operation: 'INSERT', before: null, after: retry },
      { table: rollups.name, operation: 'UPDATE', before: rollups.before[0], after: rollups.after[0] },
    ],
    query: joinDemoQuery,
    correctedQuery: correction,
    verification: { kind: 'verified-demo-join', actual, expected: before, corrected },
    limitations: [],
  };
}

let incident: Promise<TransactionWorkspace> | undefined;

export function loadJoinDemo() {
  incident ??= executeIncident().catch((error) => {
    incident = undefined;
    throw error;
  });
  return incident;
}
