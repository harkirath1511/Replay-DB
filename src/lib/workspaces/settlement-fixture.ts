import type { FixtureValue, TransactionColumn, TransactionTable } from './transaction-model';

export const JOIN_DEMO_TABLE = 'settlement_rollups';
export const settlementQueryTables = ['settlement_merchants', 'settlement_orders', 'settlement_attempts'];

function table(name: string, columns: [string, TransactionColumn['type']][], before: FixtureValue[][], after = before): TransactionTable {
  return { name, columns: columns.map(([column, type]) => ({ name: column, type })), before, after };
}

export function settlementFixture(amount = 1_000, secondOrder = false) {
  const merchants = table('settlement_merchants', [['id', 'integer'], ['active', 'boolean']], [[11, true], [12, false]]);
  const orderRows: FixtureValue[][] = [[301, 11, amount, 'ready'], [302, 12, 750, 'ready'], [303, 11, 600, 'pending']];
  const attemptRows: FixtureValue[][] = [[401, 301, 'captured'], [404, 302, 'captured'], [405, 303, 'captured']];
  if (secondOrder) {
    orderRows.push([304, 11, amount, 'ready']);
    attemptRows.push([406, 304, 'captured']);
  }
  const expected = secondOrder ? amount * 2 : amount;
  const retry = [402, 301, 'failed'];
  const orders = table('settlement_orders', [['id', 'integer'], ['merchant_id', 'integer'], ['amount', 'integer'], ['state', 'text']], orderRows);
  const attempts = table('settlement_attempts', [['id', 'integer'], ['order_id', 'integer'], ['status', 'text']], attemptRows, [...attemptRows, retry]);
  const rollups = table(JOIN_DEMO_TABLE, [['id', 'integer'], ['total', 'integer']], [[501, expected]], [[501, expected + amount]]);
  return { tables: [merchants, orders, attempts, rollups], retry, expected };
}
