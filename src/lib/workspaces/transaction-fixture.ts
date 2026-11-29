import { randomInt } from 'node:crypto';
import type { ReplayEvent } from '../types/event';
import { capturedJoins } from './captured-joins';
import { WorkspaceError } from './model';
import {
  sourceTableKey, TRANSACTION_EVENT_LIMIT, type FixtureValue, type Snapshot, type SourceColumn,
  type SourceRelationship, type SourceTable, type TransactionColumn, type TransactionRelationship, type TransactionWorkspace,
} from './transaction-model';

type Row = Record<string, unknown>;
type Table = {
  name: string;
  columns: Map<string, { name: string; values: unknown[]; domain: string }>;
  before: Map<string, Row>;
  after: Map<string, Row>;
  seen: Set<string>;
};

const MAX_TABLES = 10;
const MAX_COLUMNS = 24;
const MAX_RELATIONSHIPS = 30;
const valueKey = (value: unknown) => JSON.stringify(value);
const endpointKey = (column: SourceColumn) => JSON.stringify([column.schema, column.table, column.column]);
const operationTable = (event: ReplayEvent) => ({ schema: event.tableSchema, table: event.tableName });

export type TransactionMetadata = { relationships: SourceRelationship[]; primaryKeys: Map<string, string[]>; incomplete?: boolean };

function buildStarterQuery(tables: TransactionWorkspace['tables'], relationships: TransactionRelationship[], root: string) {
  const included = new Set([root]);
  const lines = [`SELECT * FROM ${root}`];
  for (let pass = 0; pass < tables.length; pass++) {
    const previous = included.size;
    for (const { left, right } of relationships) {
      if (included.has(left.table) === included.has(right.table)) continue;
      const joining = included.has(left.table) ? right : left;
      const other = joining === left ? right : left;
      lines.push(`LEFT JOIN ${joining.table}\n  ON ${joining.table}.${joining.column} = ${other.table}.${other.column}`);
      included.add(joining.table);
    }
    if (included.size === previous) break;
  }
  return lines.join('\n') + ';';
}

export function buildTransactionFixture(events: ReplayEvent[], metadata: TransactionMetadata): TransactionWorkspace {
  if (!events.length) throw new WorkspaceError('This transaction has no captured row changes.', 404);
  if (events.length > TRANSACTION_EVENT_LIMIT) throw new WorkspaceError(`Choose a transaction with at most ${TRANSACTION_EVENT_LIMIT} captured changes.`, 422);
  const tables = new Map<string, Table>();
  const roots = new Map<string, string>();

  function tableFor(source: SourceTable) {
    const key = sourceTableKey(source);
    let table = tables.get(key);
    if (!table) {
      if (tables.size === MAX_TABLES) throw new WorkspaceError('This transaction involves more than 10 captured or related tables.', 422);
      table = { name: `table_${tables.size + 1}`, columns: new Map(), before: new Map(), after: new Map(), seen: new Set() };
      tables.set(key, table);
    }
    return table;
  }

  function columnFor(source: SourceColumn) {
    const table = tableFor(source);
    let column = table.columns.get(source.column);
    if (!column) {
      if (table.columns.size === MAX_COLUMNS) throw new WorkspaceError('A table in this transaction has more than 24 captured columns.', 422);
      column = { name: `field_${table.columns.size + 1}`, values: [], domain: endpointKey(source) };
      table.columns.set(source.column, column);
      roots.set(column.domain, column.domain);
    }
    return column;
  }

  function root(domain: string): string {
    const parent = roots.get(domain)!;
    if (parent === domain) return domain;
    const key = root(parent);
    roots.set(domain, key);
    return key;
  }

  const knownQueries = new Map<string, Set<string>>();
  let queryContextIncomplete = false;
  for (const event of events) {
    const source = operationTable(event);
    const table = tableFor(source);
    const primaryKey = metadata.primaryKeys.get(sourceTableKey(source));
    const identity = (row: Row) => primaryKey?.every((key) => row[key] != null)
      ? valueKey(primaryKey.map((key) => row[key]))
      : valueKey([event.recordPk === 'unknown' ? event.eventId : event.recordPk]);
    if (event.oldState) {
      const key = identity(event.oldState);
      if (!table.seen.has(key)) table.before.set(key, event.oldState);
      table.after.delete(key);
      table.seen.add(key);
    }
    if (event.newState) {
      const key = identity(event.newState);
      table.after.set(key, event.newState);
      table.seen.add(key);
    }
    for (const row of [event.oldState, event.newState]) {
      for (const [column, value] of Object.entries(row ?? {})) columnFor({ ...source, column }).values.push(value);
    }
    if (event.clientQuery && event.clientQuery.length <= 8_192) {
      if (!knownQueries.has(source.schema)) knownQueries.set(source.schema, new Set());
      knownQueries.get(source.schema)!.add(event.clientQuery);
    } else {
      queryContextIncomplete = true;
    }
  }

  const captured = [...knownQueries].flatMap(([schema, queries]) => [...queries].flatMap((query) => capturedJoins(query, schema)));
  const relationships: TransactionRelationship[] = [];
  const edges: SourceRelationship[] = [];
  const seenEdges = new Set<string>();
  let omittedRelationships = false;
  for (const edge of [...metadata.relationships, ...captured]) {
    const key = JSON.stringify([edge.kind, ...[endpointKey(edge.left), endpointKey(edge.right)].sort()]);
    if (seenEdges.has(key)) continue;
    const newTables = new Set([edge.left, edge.right].map(sourceTableKey).filter((key) => !tables.has(key)));
    const exceedsColumnLimit = [edge.left, edge.right].some((endpoint) => {
      const table = tables.get(sourceTableKey(endpoint));
      return table && table.columns.size >= MAX_COLUMNS && !table.columns.has(endpoint.column);
    });
    if (edges.length === MAX_RELATIONSHIPS || tables.size + newTables.size > MAX_TABLES || exceedsColumnLimit) {
      omittedRelationships = true;
      continue;
    }
    seenEdges.add(key);
    edges.push(edge);
    const left = columnFor(edge.left);
    const right = columnFor(edge.right);
    relationships.push({
      kind: edge.kind,
      left: { table: tableFor(edge.left).name, column: left.name },
      right: { table: tableFor(edge.right).name, column: right.name },
    });
    roots.set(root(left.domain), root(right.domain));
  }

  // Add only the referenced keys absent from the captured change set. No
  // source business table is queried to generate an otherwise missing row.
  let addedRelatedRows = false;
  for (const { kind, left, right } of edges) {
    if (kind !== 'foreign-key') continue;
    const leftTable = tableFor(left);
    const rightTable = tableFor(right);
    for (const phase of ['before', 'after'] satisfies Snapshot[]) {
      const referenced = new Set([...rightTable[phase].values()].map((row) => valueKey(row[right.column])));
      for (const row of leftTable[phase].values()) {
        const value = row[left.column];
        if (value == null || referenced.has(valueKey(value))) continue;
        const key = valueKey(value);
        referenced.add(key);
        rightTable[phase].set(`reference:${right.column}:${key}`, { [right.column]: value });
        columnFor(right).values.push(value);
        addedRelatedRows = true;
      }
    }
  }

  let addedJoinExamples = false;
  for (const { kind, left, right } of edges) {
    if (kind !== 'captured-join') continue;
    const leftTable = tableFor(left);
    const rightTable = tableFor(right);
    if (leftTable.seen.size && rightTable.seen.size) continue;
    for (const phase of ['before', 'after'] satisfies Snapshot[]) {
      const leftValues = [...leftTable[phase].values()].map((row) => row[left.column]).filter((value) => value != null);
      const rightValues = [...rightTable[phase].values()].map((row) => row[right.column]).filter((value) => value != null);
      const records: { table: Table; endpoint: SourceColumn; known: unknown[]; seed: unknown[] }[] = [
        { table: leftTable, endpoint: left, known: leftValues, seed: rightValues },
        { table: rightTable, endpoint: right, known: rightValues, seed: leftValues },
      ];
      for (const { table, endpoint, known, seed } of records) {
        if (table.seen.size || known.length) continue;
        const illustrative = seed[0] ?? (!leftTable.seen.size && !rightTable.seen.size ? '\0join-example' : null);
        if (illustrative == null) continue;
        // These rows demonstrate a captured predicate when the input table was read-only.
        const existing = table[phase].values().next().value;
        if (existing) Object.defineProperty(existing, endpoint.column, { value: illustrative, enumerable: true, configurable: true });
        else table[phase].set('join-example', { [endpoint.column]: illustrative });
        columnFor(endpoint).values.push(illustrative);
        addedJoinExamples = true;
      }
    }
  }

  const domains = new Map<string, { types: Set<string>; replacements: Map<string, FixtureValue> }>();
  const privateValues = new Set<string>();
  for (const table of tables.values()) {
    for (const col of table.columns.values()) {
      const domain = root(col.domain);
      if (!domains.has(domain)) domains.set(domain, { types: new Set(), replacements: new Map() });
      const types = domains.get(domain)!.types;
      for (const value of col.values) if (value != null) {
        types.add(typeof value);
        privateValues.add(valueKey(value));
      }
    }
  }
  const syntheticType = (types: Set<string>): TransactionColumn['type'] => {
    if (types.size === 1 && types.has('number')) return 'integer';
    if (types.size === 1 && types.has('boolean')) return 'boolean';
    return 'text';
  };
  let nextNumber = randomInt(100_000, 900_000);
  let nextText = randomInt(100_000, 900_000);
  function syntheticRow(table: Table, row: Row) {
    return [...table.columns].map(([name, column]) => {
      const value = Object.hasOwn(row, name) ? row[name] : null;
      if (value == null) return null;
      const domain = domains.get(root(column.domain))!;
      const identity = valueKey(value);
      if (!domain.replacements.has(identity)) {
        const type = syntheticType(domain.types);
        let replacement: FixtureValue;
        if (type === 'boolean') replacement = !value;
        else {
          do {
            replacement = type === 'integer' ? nextNumber++ : `sample_${nextText++}`;
          } while (privateValues.has(valueKey(replacement)));
        }
        domain.replacements.set(identity, replacement);
      }
      return domain.replacements.get(identity)!;
    });
  }

  const generated = [...tables.values()].map((table) => ({
    name: table.name,
    columns: [...table.columns.values()].map((column) => ({ name: column.name, type: syntheticType(domains.get(root(column.domain))!.types) })),
    before: [...table.before.values()].map((row) => syntheticRow(table, row)),
    after: [...table.after.values()].map((row) => syntheticRow(table, row)),
  }));
  if (generated.some((table) => !table.columns.length)) throw new WorkspaceError('Some captured tables have no row or column details to replay.', 422);
  const changes = events.map((event) => {
    const table = tableFor(operationTable(event));
    return {
      table: table.name, operation: event.operationType,
      before: event.oldState && syntheticRow(table, event.oldState),
      after: event.newState && syntheticRow(table, event.newState),
    };
  });
  const rootTable = relationships.find(({ kind }) => kind === 'captured-join')?.left.table
    ?? generated.find((table) => table.after.length)?.name ?? generated[0].name;
  return {
    version: 2, title: 'Synthetic transaction replay',
    description: `Inspect ${events.length} captured ${events.length === 1 ? 'change' : 'changes'} on fictional rows. Switch between the before and after snapshots or run a query across the generated tables.`,
    tables: generated, relationships, changes, query: buildStarterQuery(generated, relationships, rootTable),
    verification: { kind: 'transaction-replay' },
    limitations: [
      'The starter SQL shows inferred relationships. Business rules, original SQL literals, and uncaptured queries are outside the replay.',
      ...(addedRelatedRows ? ['Some related rows contain only a fictional reference key because their original row was outside the captured changes.'] : []),
      ...(addedJoinExamples ? ['Illustrative join rows were added for tables whose data was outside the captured changes.'] : []),
      ...(queryContextIncomplete || metadata.incomplete || omittedRelationships ? ['Some query or constraint context was unavailable or exceeded the fixture limits.'] : []),
    ],
  };
}
