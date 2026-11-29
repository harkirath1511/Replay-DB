import { z } from 'zod';

export const SQL_LIMIT = 4_096;
export const CASE_FILE_LIMIT = 512;
export const identifierPattern = '[a-z][a-z0-9_]{0,31}';
export const identifier = z.string().regex(new RegExp(`^${identifierPattern}$`));

export const schemaInput = z.object({
  parent: z.object({ table: identifier, key: identifier, amount: identifier }).strict(),
  child: z.object({ table: identifier, key: identifier, foreignKey: identifier, status: identifier.optional() }).strict(),
}).strict().refine(({ parent, child }) => (
  parent.table !== child.table && parent.key !== parent.amount &&
  child.key !== child.foreignKey && child.status !== child.key && child.status !== child.foreignKey
), 'Use distinct table names and distinct columns within each table.');

const seedChoice = z.enum(['payment-attempts', 'matching-statuses', 'null-statuses', 'single-child']);
const casePattern = z.enum(['different', 'same', 'both-null', 'one-null', 'single', 'single-null']);

export const localCaseSchema = z.object({ version: z.literal(1), pattern: casePattern }).strict();
export type LocalCase = z.infer<typeof localCaseSchema>;

export const workspaceInput = z.object({
  title: z.string().trim().min(1).max(100),
  description: z.string().trim().min(1).max(700),
  schema: schemaInput,
  source: z.union([
    z.object({ seed: seedChoice }).strict(),
    z.object({ local: localCaseSchema }).strict(),
  ]),
  query: z.string().trim().min(1).max(SQL_LIMIT),
  check: z.enum(['sum-parent-once', 'count-parent-once']),
}).strict();

export type WorkspaceInput = z.infer<typeof workspaceInput>;
export type WorkspaceSchema = WorkspaceInput['schema'];
export type Status = 'success' | 'failed' | 'sample_a' | 'sample_b' | null;
export type Fixture = {
  parent: { key: number; amount: number };
  children: { key: number; foreignKey: number; status?: Status }[];
};

export type Workspace = Pick<WorkspaceInput, 'title' | 'description' | 'schema' | 'query'> & {
  version: 1;
  rows: Fixture;
  check: { kind: WorkspaceInput['check']; expected: number };
  verification: { kind: 'generated'; actual: number; singleChildActual: number };
};

export function exampleQuery({ parent, child }: WorkspaceSchema, check: WorkspaceInput['check'] = 'sum-parent-once') {
  const aggregate = check === 'sum-parent-once' ? `SUM(p.${parent.amount})` : `COUNT(p.${parent.key})`;
  return `SELECT ${aggregate} AS total\nFROM ${parent.table} AS p\nJOIN ${child.table} AS c ON c.${child.foreignKey} = p.${parent.key};`;
}

const demoSchema = {
  parent: { table: 'orders', key: 'id', amount: 'amount' },
  child: { table: 'payment_attempts', key: 'id', foreignKey: 'order_id', status: 'status' },
} satisfies WorkspaceSchema;

export const demoInput = {
  title: 'An order counted twice',
  description: 'One ₹1,000 order has a successful payment attempt and a failed retry. Joining both attempts doubles the amount in the report. The paid order should contribute ₹1,000 once.',
  schema: demoSchema,
  source: { seed: 'payment-attempts' },
  query: exampleQuery(demoSchema),
  check: 'sum-parent-once',
} satisfies WorkspaceInput;

export const demoFix = `${demoInput.query.slice(0, -1)}\nWHERE c.status = 'success';`;

export class WorkspaceError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}
