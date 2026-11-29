import { identifierPattern, WorkspaceError, type WorkspaceInput } from './model';

// The server accepts a bounded aggregate grammar. Every table and column is
// checked against the fixture, and the grammar has no comments or free-form literals.
const word = String.raw`(?:${identifierPattern}|"${identifierPattern}")`;
const ref = String.raw`${word}\s*\.\s*${word}`;
const alias = (name: string) => String.raw`(?:\s+(?:AS\s+)?(?<${name}>${word}))?`;
const select = new RegExp([
  String.raw`^SELECT\s+(?<aggregate>SUM|COUNT)\s*\(\s*(?<column>${ref})\s*\)(?:\s+AS\s+${word})?`,
  String.raw`\s+FROM\s+(?<parent>${word})${alias('parentAlias')}`,
  String.raw`\s+(?:(?:INNER|LEFT(?:\s+OUTER)?)\s+)?JOIN\s+(?<child>${word})${alias('childAlias')}`,
  String.raw`\s+ON\s+(?<left>${ref})\s*=\s*(?<right>${ref})`,
  String.raw`(?:\s+WHERE\s+(?<status>${ref})\s*(?:IS\s+(?:NOT\s+)?NULL|=\s*'(?:success|failed|sample_a|sample_b)'))?\s*;?$`,
].join(''), 'i');

function unquote(word: string) {
  // Unquoted PostgreSQL identifiers fold to lowercase. Quoted ones don't.
  return word.startsWith('"') ? word.slice(1, -1) : word.toLowerCase();
}

function normalizeReference(value: string) {
  return value.split('.').map((part) => unquote(part.trim())).join('.');
}

export function validateAuthorQuery({ query, schema, check }: WorkspaceInput) {
  const match = select.exec(query);
  const groups = match?.groups;
  const { parent, child } = schema;
  if (!match || !groups) {
    throw new WorkspaceError('Use one SUM or COUNT and one INNER or LEFT JOIN on the selected keys. You can filter the child status using IS NULL, IS NOT NULL, or a fictional status literal. Remove SQL comments and other literals.');
  }

  const parentAlias = unquote(groups.parentAlias ?? groups.parent);
  const childAlias = unquote(groups.childAlias ?? groups.child);
  const isSum = check === 'sum-parent-once';
  const aggregate = isSum ? 'sum' : 'count';
  const column = isSum ? parent.amount : parent.key;
  if (groups.aggregate.toLowerCase() !== aggregate || normalizeReference(groups.column) !== `${parentAlias}.${column}`) {
    throw new WorkspaceError(isSum ? 'The sum check requires SUM of the selected parent amount.' : 'The count check requires COUNT of the selected parent key.');
  }
  const join = [normalizeReference(groups.left), normalizeReference(groups.right)].sort();
  const keys = [`${parentAlias}.${parent.key}`, `${childAlias}.${child.foreignKey}`].sort();
  if (unquote(groups.parent) !== parent.table || unquote(groups.child) !== child.table || parentAlias === childAlias ||
      join.some((key, index) => key !== keys[index]) ||
      (groups.status && (!child.status || normalizeReference(groups.status) !== `${childAlias}.${child.status}`))) {
    throw new WorkspaceError('Join the selected parent key to the child foreign key. An optional filter can use the selected child status column.');
  }
}
