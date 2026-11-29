import type { SourceRelationship, SourceTable } from './transaction-model';

const tokens = /--[^\r\n]*|\/\*[\s\S]*?\*\/|(?<tag>\$[a-z_0-9]*\$)[\s\S]*?\k<tag>|(?:[eE])?'(?:''|\\[\s\S]|[^'])*'|"(?:""|[^"])*"|[a-z_][a-z_0-9$]*|[^\s]/gi;
const reserved = new Set(['on', 'using', 'where', 'join', 'left', 'right', 'inner', 'outer', 'full', 'cross', 'group', 'order', 'limit', 'set', 'returning', 'having', 'union']);

function identifier(token: string | undefined) {
  if (!token) return null;
  if (token.startsWith('"') && token.endsWith('"')) return token.slice(1, -1).replaceAll('""', '"');
  return /^[a-z_][a-z_0-9$]*$/i.test(token) ? token.toLowerCase() : null;
}

export function capturedJoins(sql: string, defaultSchema: string): SourceRelationship[] {
  // Inspect captured text structurally. Literal contents and comments never
  // enter the output, and this SQL is never executed by the workspace service.
  if (sql.length > 8_192) return [];
  const input = Array.from(sql.matchAll(tokens), ([token]) => token)
    .filter((token) => !token.startsWith('--') && !token.startsWith('/*'));
  if (input.slice(0, -1).includes(';')) return [];
  const aliases = new Map<string, SourceTable | null>();
  const addAlias = (name: string, table: SourceTable) => {
    const previous = aliases.get(name);
    aliases.set(name, previous !== undefined && (previous?.schema !== table.schema || previous?.table !== table.table) ? null : table);
  };

  for (let i = 0; i < input.length; i++) {
    if (!['from', 'join', 'update'].includes(input[i].toLowerCase())) continue;
    let end = i + 2;
    let schema = defaultSchema;
    let table = identifier(input[i + 1]);
    if (table && input[end] === '.') {
      schema = table;
      table = identifier(input[end + 1]);
      end += 2;
    }
    if (!table || input[end] === '(') continue;
    const alias = identifier(input[end]?.toLowerCase() === 'as' ? input[end + 1] : input[end]);
    addAlias(alias && !reserved.has(alias) ? alias : table, { schema, table });
  }

  const joins: SourceRelationship[] = [];
  for (let i = 0; i < input.length; i++) {
    if (input[i].toLowerCase() !== 'on') continue;
    for (let start = i + 1; start + 6 < input.length; start += 8) {
      const [left, leftDot, leftColumn, equals, right, rightDot, rightColumn] = input.slice(start, start + 7);
      if (leftDot !== '.' || rightDot !== '.' || equals !== '=') break;
      const leftTable = aliases.get(identifier(left) ?? '');
      const rightTable = aliases.get(identifier(right) ?? '');
      const lcol = identifier(leftColumn);
      const rcol = identifier(rightColumn);
      if (leftTable && rightTable && lcol && rcol) {
        joins.push({ left: { ...leftTable, column: lcol }, right: { ...rightTable, column: rcol }, kind: 'captured-join' });
      }
      if (input[start + 7]?.toLowerCase() !== 'and') break;
    }
  }
  return joins;
}
