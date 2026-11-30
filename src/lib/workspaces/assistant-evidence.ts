import { z } from 'zod';
import { aggregateTables } from './fix-check';
import { SQL_LIMIT, WorkspaceError } from './model';
import { settlementQueryTables } from './settlement-fixture';
import type { VerifiedWorkspace } from './transaction-model';

const MAX_CONTEXT_BYTES = 12_288;

export function buildAssistantEvidence(workspace: VerifiedWorkspace) {
  const tables = workspace.version === 1
    ? aggregateTables(workspace)
    : workspace.tables.filter(({ name }) => settlementQueryTables.includes(name));
  const expected = workspace.version === 1 ? workspace.check.expected : workspace.verification.expected;
  const rule = workspace.version === 2
    ? 'Sum each ready order once if its merchant is active and it has at least one captured attempt.'
    : workspace.check.kind === 'sum-parent-once' ? 'Sum each matched parent amount once.' : 'Count each matched parent once.';

  // Project the approved payload explicitly. Descriptions, corrected SQL,
  // unrelated changes, and all source and ownership metadata stay out.
  const evidence = {
    check: { ref: 'check:result', rule, expected, observed: workspace.verification.actual },
    sql: workspace.query.split('\n').map((line, index) => ({ ref: `sql:${index + 1}`, line })),
    tables: tables.map(({ name, columns, after }) => ({
      name, columns,
      rows: after.map((values, index) => ({ ref: `row:${name}:${index + 1}`, values })),
    })),
  };
  if (Buffer.byteLength(JSON.stringify(evidence)) > MAX_CONTEXT_BYTES) {
    throw new WorkspaceError('This reproduction has too much evidence for an explanation.', 422);
  }
  return evidence;
}

export type AssistantEvidence = ReturnType<typeof buildAssistantEvidence>;

const suggestedSql = z.string().trim().min(1).max(SQL_LIMIT).regex(/^(SELECT|WITH)\b/i);

const answerSchema = z.object({
  observedFailure: z.string().trim().min(1).max(360),
  explanation: z.array(z.object({
    text: z.string().trim().min(1).max(600),
    references: z.array(z.string().min(1).max(70)).min(1).max(6),
  }).strict()).min(1).max(5),
  suggestedSql,
  whyItHelps: z.string().trim().min(1).max(600),
  uncertainties: z.array(z.string().trim().min(1).max(400)).max(4),
}).strict();

const string = { type: 'string' } as const;
const array = (items: object) => ({ type: 'array', items });
const object = (properties: Record<string, object>) => ({
  type: 'object', additionalProperties: false, required: Object.keys(properties), properties,
});

export const assistantOutputSchema = object({
  observedFailure: string,
  explanation: array(object({ text: string, references: array(string) })),
  suggestedSql: string, whyItHelps: string, uncertainties: array(string),
});

export const chatOutputSchema = object({
  answer: string, references: array(string), suggestedSql: { anyOf: [string, { type: 'null' }] },
});

const chatReplySchema = z.object({
  answer: z.string().trim().min(1).max(1_400),
  references: z.array(z.string().min(1).max(70)).max(10),
  suggestedSql: suggestedSql.nullable(),
}).strict();

const privateText = /\b(?:gsk_|sk-|ghp_|github_pat_|xox[baprs]-)[a-z0-9_-]{12,}|\bBearer\s+[a-z0-9_.-]{12,}|\b(?:password|token|api[_ -]?key)\s*[:=]\s*\S+|(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?):\/\//i;
const chatText = (limit: number) => z.string().trim().min(1).max(limit)
  .refine((value) => !/[\r\n]/.test(value) && !privateText.test(value));

export const chatRequestSchema = z.object({
  message: chatText(400),
  history: z.array(z.object({ question: chatText(400), answer: chatText(1_400) }).strict()).max(3),
}).strict();

export type ChatRequest = z.infer<typeof chatRequestSchema>;

function evidenceReferences(evidence: AssistantEvidence) {
  return new Map<string, string>([
    [evidence.check.ref, `Expected ${evidence.check.expected}, observed ${evidence.check.observed}`],
    ...evidence.sql.filter(({ line }) => line.trim()).map(({ ref, line }) => [ref, line.trim()] as const),
    ...evidence.tables.flatMap(({ name, columns, rows }) => rows.map(({ ref, values }) => [
      ref, `${name} · ${columns.map(({ name: column }, index) => `${column} = ${JSON.stringify(values[index])}`).join(', ')}`,
    ] as const)),
  ]);
}

export function validateAssistantOutput(input: unknown, evidence: AssistantEvidence) {
  const answer = answerSchema.safeParse(input);
  if (!answer.success) return null;
  const references = evidenceReferences(evidence);
  const cited = new Set(answer.data.explanation.flatMap(({ references }) => references));
  if ([...cited].some((id) => !references.has(id)) ||
      ![...cited].some((id) => id.startsWith('row:')) || ![...cited].some((id) => id.startsWith('sql:'))) return null;
  return {
    ...answer.data,
    explanation: answer.data.explanation.map(({ text, references: ids }) => ({
      text, evidence: [...new Set(ids)].map((ref) => ({ ref, detail: references.get(ref)! })),
    })),
  };
}

export type BugExplanation = NonNullable<ReturnType<typeof validateAssistantOutput>>;

export function validateChatOutput(input: unknown, evidence: AssistantEvidence) {
  const reply = chatReplySchema.safeParse(input);
  if (!reply.success) return null;
  const references = evidenceReferences(evidence);
  const ids = [...new Set(reply.data.references)];
  if (ids.some((ref) => !references.has(ref))) return null;
  return {
    answer: reply.data.answer,
    suggestedSql: reply.data.suggestedSql,
    evidence: ids.map((ref) => ({ ref, detail: references.get(ref)! })),
  };
}

export type ChatReply = NonNullable<ReturnType<typeof validateChatOutput>>;
