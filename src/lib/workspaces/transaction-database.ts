import { PGlite } from '@electric-sql/pglite';
import { quoteIdentifier } from './schema';
import type { FixtureValue, Snapshot, TransactionTable, TransactionWorkspace } from './transaction-model';

export function transactionDdl(tables: TransactionTable[]) {
  return tables.map((table) => {
    const columns = table.columns.map((column) => `  ${quoteIdentifier(column.name)} ${column.type}`).join(',\n');
    return `CREATE TABLE ${quoteIdentifier(table.name)} (\n${columns}\n);`;
  }).join('\n\n');
}

export async function openTransactionFixture(workspace: Pick<TransactionWorkspace, 'tables'>, snapshot: Snapshot) {
  const database = await PGlite.create({ onStdout: () => true, onStderr: () => true });
  try {
    await database.exec(transactionDdl(workspace.tables));
    for (const table of workspace.tables) {
      if (!table[snapshot].length) continue;
      const params: FixtureValue[] = [];
      const tuples = table[snapshot].map((row) => `(${row.map((value) => `$${params.push(value)}`).join(', ')})`);
      await database.query(`INSERT INTO ${quoteIdentifier(table.name)} VALUES ${tuples.join(', ')}`, params);
    }
    return database;
  } catch (error) {
    await database.close();
    throw error;
  }
}
