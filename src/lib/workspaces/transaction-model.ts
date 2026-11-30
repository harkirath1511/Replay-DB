import type { OperationType } from '../types/event';
import type { Workspace } from './model';

export const TRANSACTIONS_PER_PAGE = 20;
export const TRANSACTION_EVENT_LIMIT = 40;
export const TRANSACTION_ID_PATTERN = /^(?:0|[1-9][0-9]{0,18})$/;

export type TransactionSummary = { id: string; timestamp: string; tables: string[]; operations: number };
export type TransactionPage = { transactions: TransactionSummary[]; next: string | null };

export type FixtureValue = number | string | boolean | null;
export type TransactionColumn = { name: string; type: 'integer' | 'numeric' | 'text' | 'boolean' };
export type TransactionTable = { name: string; columns: TransactionColumn[]; before: FixtureValue[][]; after: FixtureValue[][] };
export type TransactionRelationship = {
  left: { table: string; column: string };
  right: { table: string; column: string };
  kind: 'foreign-key' | 'captured-join';
};

export type TransactionWorkspace = {
  version: 2;
  title: string;
  description: string;
  tables: TransactionTable[];
  relationships: TransactionRelationship[];
  changes: { table: string; operation: OperationType; before: FixtureValue[] | null; after: FixtureValue[] | null }[];
  query: string;
  correctedQuery?: string;
  verification: { kind: 'transaction-replay' } | { kind: 'verified-demo-join'; expected: number; actual: number; corrected: number };
  limitations: string[];
};

export type PublishedWorkspace = Workspace | TransactionWorkspace;
export type VerifiedWorkspace = Workspace | (TransactionWorkspace & {
  verification: Extract<TransactionWorkspace['verification'], { kind: 'verified-demo-join' }>;
});
export type Snapshot = 'before' | 'after';

export function hasReproduction(workspace: PublishedWorkspace): workspace is VerifiedWorkspace {
  return workspace.verification.kind !== 'transaction-replay';
}

export type SourceTable = { schema: string; table: string };
export type SourceColumn = SourceTable & { column: string };
export type SourceRelationship = { left: SourceColumn; right: SourceColumn; kind: TransactionRelationship['kind'] };
export const sourceTableKey = ({ schema, table }: SourceTable) => JSON.stringify([schema, table]);
