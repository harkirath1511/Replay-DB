import { types, type PGlite } from '@electric-sql/pglite';
import { SQL_LIMIT, WorkspaceError } from './model';

const ROW_LIMIT = 50;
const OUTPUT_LIMIT = 32_768;
const numericTypes: number[] = [types.INT2, types.INT4, types.INT8, types.NUMERIC, types.FLOAT4, types.FLOAT8];
const supportedBeforeParenthesis = new Set([
  'select', 'from', 'join', 'as', 'in', 'exists', 'not', 'where', 'on', 'and', 'or',
  'sum', 'count', 'min', 'max', 'avg', 'coalesce', 'nullif', 'distinct', 'having', 'over',
]);
const sqlToken = /(?:[a-z_][a-z0-9_]*|"[a-z_][a-z0-9_]*"|'(?:[^'\\]|'')*'|\d+(?:\.\d+)?|--|\/\*|::|[\s(),.*+=<>!\/%-])/giy;

function boundedSelect(input: string) {
  const query = input.trim().replace(/;$/, '').trimEnd();
  if (!/^(SELECT|WITH)\b/i.test(query) || query.length > SQL_LIMIT) {
    throw new WorkspaceError(`Enter one SELECT query of at most ${SQL_LIMIT.toLocaleString('en-US')} characters. CTEs are supported.`);
  }

  // Limit the expression surface before passing a query to PostgreSQL. In
  // particular, arbitrary functions can allocate more memory than a row cap controls.
  const tokens: string[] = [];
  sqlToken.lastIndex = 0;
  while (sqlToken.lastIndex < query.length) {
    const match = sqlToken.exec(query);
    if (!match || match[0] === '--' || match[0] === '/*') {
      throw new WorkspaceError('Use one SELECT statement without SQL comments or additional statements.');
    }
    if (match[0].trim()) tokens.push(match[0].toLowerCase());
  }

  if (tokens[0] === 'with' && tokens[1] === 'recursive') {
    throw new WorkspaceError('Recursive queries are unavailable in the browser runner.');
  }
  for (let i = 1; i < tokens.length; i++) {
    const preceding = tokens[i - 1];
    if (tokens[i] === '(' && /^["a-z_]/.test(preceding) && !supportedBeforeParenthesis.has(preceding)) {
      throw new WorkspaceError('Use basic aggregates such as SUM, COUNT, MIN, MAX, or AVG, and SELECT expressions such as EXISTS.');
    }
  }
  return query;
}

export type QueryResult = {
  columns: string[];
  rows: (string | null)[][];
  truncated: boolean;
  matches: boolean;
};

export async function runViewerQuery(database: PGlite, input: string, expected?: number): Promise<QueryResult> {
  const query = boundedSelect(input);
  const result = await database.transaction(async (tx) => {
    await tx.exec(`SET TRANSACTION READ ONLY;
      SET LOCAL statement_timeout = '2s';
      SET LOCAL work_mem = '2MB';
      SET LOCAL temp_file_limit = '16MB';`);
    return tx.query<unknown[]>(`SELECT * FROM (\n${query}\n) AS replaydb_result LIMIT ${ROW_LIMIT + 1}`, [], {
      rowMode: 'array',
      parsers: { [types.NUMERIC]: (value) => value },
    });
  });

  const truncated = result.rows.length > ROW_LIMIT;
  const rows = result.rows.slice(0, ROW_LIMIT).map((row) => row.map((value) => value == null ? null : String(value)));
  const columns = result.fields.map((field) => field.name);
  if (new TextEncoder().encode(JSON.stringify({ rows, columns })).byteLength > OUTPUT_LIMIT) {
    throw new WorkspaceError('The query output exceeded 32 KiB. Select fewer columns or use a smaller LIMIT.');
  }
  // Compare exact integral numeric results without rounding decimal text.
  const value = rows[0]?.[0];
  const matches = rows.length === 1 && columns.length === 1 && value != null &&
    numericTypes.includes(result.fields[0].dataTypeID) && value.replace(/\.0+$/, '') === String(expected);
  return { rows, columns, truncated, matches };
}
