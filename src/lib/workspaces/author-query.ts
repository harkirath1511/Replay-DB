import { identifierPattern, WorkspaceError, type WorkspaceSchema } from './model';

// The server accepts a bounded aggregate grammar. Every table and column is
// checked against the fixture, and the grammar has no comments or free-form literals.
const word = String.raw`(?:${identifierPattern}|"${identifierPattern}")`;
const ref = String.raw`${word}\s*\.\s*${word}`;
const alias = (name: string) => String.raw`(?:\s+(?:AS\s+)?(?<${name}>${word}))?`;
const select = new RegExp([
  String.raw`^SELECT\s+SUM\s*\(\s*(?<amount>${ref})\s*\)(?:\s+AS\s+${word})?`,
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

export function validateAuthorQuery(query: string, schema: WorkspaceSchema) {
  const match = select.exec(query);
  const groups = match?.groups;
  const { parent, child } = schema;
  if (!match || !groups) {
    throw new WorkspaceError('Use SELECT SUM(parent.amount) with one INNER or LEFT JOIN on the selected keys. You can filter the child status using IS NULL, IS NOT NULL, or a fictional status literal. Remove SQL comments and other literals.');
  }

  const parentAlias = unquote(groups.parentAlias ?? groups.parent);
  const childAlias = unquote(groups.childAlias ?? groups.child);
  const join = [normalizeReference(groups.left), normalizeReference(groups.right)].sort();
  const keys = [`${parentAlias}.${parent.key}`, `${childAlias}.${child.foreignKey}`].sort();
  if (unquote(groups.parent) !== parent.table || unquote(groups.child) !== child.table || parentAlias === childAlias ||
      normalizeReference(groups.amount) !== `${parentAlias}.${parent.amount}` || join.some((key, index) => key !== keys[index]) ||
      (groups.status && (!child.status || normalizeReference(groups.status) !== `${childAlias}.${child.status}`))) {
    throw new WorkspaceError('The query must sum the selected parent amount and join the selected parent key to the child foreign key. An optional filter can use the selected child status column.');
  }
}
