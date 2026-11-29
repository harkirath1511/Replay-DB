import { randomInt } from 'node:crypto';
import type { Fixture, LocalCase, Status, WorkspaceInput } from './model';

const seedStatuses = {
  'payment-attempts': ['success', 'failed'],
  'matching-statuses': ['sample_a', 'sample_a'],
  'null-statuses': [null, null],
  'single-child': ['sample_a'],
} satisfies Record<string, Status[]>;

const localStatuses = {
  different: ['sample_a', 'sample_b'],
  same: ['sample_a', 'sample_a'],
  'both-null': [null, null],
  'one-null': [null, 'sample_a'],
  single: ['sample_a'],
  'single-null': [null],
} satisfies Record<LocalCase['pattern'], Status[]>;

export function generateFixture(input: WorkspaceInput, fixed?: { key: number; amount: number }): Fixture {
  const seed = 'seed' in input.source ? input.source.seed : undefined;
  const statuses = 'local' in input.source ? localStatuses[input.source.local.pattern] : seedStatuses[input.source.seed];
  const key = fixed?.key ?? randomInt(100_000, 900_000);
  const amount = fixed?.amount ?? (seed === 'payment-attempts' ? 1_000 : randomInt(200, 9_500));
  return {
    parent: { key, amount },
    children: statuses.map((status, index) => ({
      key: key + 1 + index,
      foreignKey: key,
      ...(input.schema.child.status ? { status } : {}),
    })),
  };
}
