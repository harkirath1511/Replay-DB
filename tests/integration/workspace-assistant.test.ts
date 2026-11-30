import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { assistantWorkspaceLimit } from '@/lib/workspaces/assistant-rate-window';
import { openFixture } from '@/lib/workspaces/database';
import { testWorkspaceFix } from '@/lib/workspaces/fix-check';
import { loadJoinDemo } from '@/lib/workspaces/join-demo';
import { demoFix } from '@/lib/workspaces/model';
import { WorkspacePublication } from '@/lib/workspaces/publication';
import { newToken, WorkspaceStore } from '@/lib/workspaces/store';
import { openTransactionFixture } from '@/lib/workspaces/transaction-database';
import { hasReproduction } from '@/lib/workspaces/transaction-model';
import { loadDemoWorkspace } from '@/lib/workspaces/verify';
import { runViewerQuery } from '@/lib/workspaces/viewer-query';

const diagnosis = {
  observedFailure: 'The batch returned 2,000 when it should have returned 1,000.',
  explanation: [{
    text: 'Order 301 has a captured attempt (401) and a failed retry (402). The JOIN matches both rows and SUM adds the order amount twice.',
    references: ['sql:3', 'row:settlement_orders:1', 'row:settlement_attempts:1', 'row:settlement_attempts:4', 'check:result'],
  }],
  suggestedSql: '',
  whyItHelps: 'Keeping the existence check preserves eligibility and removes the joined attempts that repeat each order.',
  uncertainties: ['This check covers the published fixture.'],
};

let directory: string;
let assistant: typeof import('@/app/api/v1/workspaces/[id]/assistant/route');
let workspace: Awaited<ReturnType<typeof loadJoinDemo>>;
const provider = vi.fn<typeof fetch>();

function answer(output: unknown) {
  return new Response(JSON.stringify({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(output) }] }] }));
}

function ownedRequest(id: string, key?: string, method = 'POST', body?: string | Uint8Array<ArrayBuffer>) {
  return new Request(`http://localhost/api/v1/workspaces/${id}/assistant`, {
    method, headers: key ? { Authorization: `Bearer ${key}` } : undefined, body,
  });
}

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'replaydb-assistant-'));
  vi.stubEnv('REPLAYDB_WORKSPACE_DIR', directory);
  vi.stubEnv('VERCEL', undefined);
  vi.stubEnv('BLOB_STORE_ID', undefined);
  vi.stubEnv('BLOB_READ_WRITE_TOKEN', undefined);
  vi.stubEnv('GROQ_API_KEY', undefined);
  vi.stubEnv('OPENAI_API_KEY', 'test-only-model-key');
  vi.stubEnv('REPLAYDB_OPENAI_MODEL', 'test-model');
  assistant = await import('@/app/api/v1/workspaces/[id]/assistant/route');
  workspace = await loadJoinDemo();
  diagnosis.suggestedSql = workspace.correctedQuery!;
}, 30_000);

it('applies the same two-fixture check to legacy aggregate workspaces', async () => {
  const legacy = await loadDemoWorkspace();
  const results = await testWorkspaceFix(legacy, demoFix, async (fixture, sql) => {
    const db = fixture.kind === 'aggregate' ? await openFixture(fixture.schema, fixture.rows) : await openTransactionFixture(fixture, fixture.snapshot);
    try {
      return await runViewerQuery(db, sql, fixture.expected);
    } finally {
      await db.close();
    }
  });
  expect(results).toMatchObject([
    { expected: 1_000, result: { rows: [['1000']], matches: true } },
    { expected: 3_478, result: { rows: [['3478']], matches: true } },
  ]);
}, 30_000);

beforeEach(() => {
  provider.mockReset();
  vi.stubGlobal('fetch', provider);
});

afterEach(() => vi.unstubAllGlobals());

afterAll(async () => {
  vi.unstubAllEnvs();
  await rm(directory, { recursive: true, force: true });
});

it('sends only approved synthetic evidence and resolves citations to actual rows and SQL', async () => {
  provider.mockResolvedValue(answer(diagnosis));
  const store = new WorkspaceStore(directory);
  const publication = new WorkspacePublication(store);
  const { previewToken } = await publication.prepare(async () => ({
    ...workspace, description: 'private-description-canary', limitations: ['draft-note-canary'],
    tables: [...workspace.tables, {
      name: 'table_99', columns: [{ name: 'field_1', type: 'text' }],
      before: [], after: [['unrelated-row-canary']],
    }],
  }));
  const { id, ownerToken } = await publication.publish(previewToken, true);
  const response = await assistant.POST(ownedRequest(id, ownerToken, 'POST', new Uint8Array()), { params: Promise.resolve({ id }) });
  expect(response.status).toBe(200);
  const { explanation } = await response.json();
  expect(explanation.explanation[0].evidence.map(({ detail }: { detail: string }) => detail)).toEqual(expect.arrayContaining([
    'JOIN settlement_attempts a ON a.order_id = o.id',
    'settlement_attempts · id = 401, order_id = 301, status = "captured"',
    'settlement_attempts · id = 402, order_id = 301, status = "failed"',
    'Expected 1000, observed 2000',
  ]));
  const [url, init] = provider.mock.calls[0];
  expect(url).toBe('https://api.openai.com/v1/responses');
  const request = JSON.parse(String(init?.body));
  expect(request).toMatchObject({ model: 'test-model', store: false, text: { format: { strict: true } } });
  expect(request).not.toHaveProperty('tools');
  const evidence = JSON.parse(request.input);
  expect(Object.keys(evidence).sort()).toEqual(['check', 'sql', 'tables']);
  expect(evidence.sql.map(({ line }: { line: string }) => line).join('\n')).toBe(workspace.query);
  for (const secret of [id, ownerToken, previewToken, 'test-only-model-key', 'private-description-canary', 'draft-note-canary', 'unrelated-row-canary', 'settlement_rollups']) {
    expect(String(init?.body)).not.toContain(secret);
  }
});

it('denies unpublished, unauthenticated, mismatched-owner, and revoked requests before calling the provider', async () => {
  const store = new WorkspaceStore(directory);
  const publication = new WorkspacePublication(store);
  const { previewToken } = await publication.prepare(async () => workspace);
  const { id, ownerToken } = await publication.publish(previewToken, true);
  const unpublished = await publication.prepare(async () => workspace);
  const other = await store.publish(workspace);
  const route = { params: Promise.resolve({ id }) };
  expect((await assistant.POST(ownedRequest(id), route)).status).toBe(404);
  expect((await assistant.POST(ownedRequest(id, other.ownerToken), route)).status).toBe(404);
  expect((await assistant.GET(ownedRequest(id, other.ownerToken, 'GET'), route)).status).toBe(404);
  expect((await assistant.POST(ownedRequest(unpublished.previewToken, newToken()), { params: Promise.resolve({ id: unpublished.previewToken }) })).status).toBe(404);
  expect((await assistant.POST(ownedRequest(id, ownerToken, 'POST', '{"sql":"unreviewed SQL"}'), route)).status).toBe(400);
  await expect(store.revoke(id, ownerToken)).resolves.toBe(true);
  expect((await assistant.POST(ownedRequest(id, ownerToken), route)).status).toBe(404);
  expect(provider).not.toHaveBeenCalled();
});

it('uses Groq structured output with the same approved evidence and response validation', async () => {
  vi.stubEnv('GROQ_API_KEY', 'test-only-groq-key');
  vi.stubEnv('REPLAYDB_GROQ_MODEL', undefined);
  try {
    const { id, ownerToken } = await new WorkspaceStore(directory).publish(workspace);
    provider.mockResolvedValue(Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(diagnosis) } }] }));
    const response = await assistant.POST(ownedRequest(id, ownerToken), { params: Promise.resolve({ id }) });
    expect(response.status).toBe(200);
    expect((await response.json()).explanation.suggestedSql).toBe(diagnosis.suggestedSql);
    const [url, init] = provider.mock.calls[0];
    expect(url).toBe('https://api.groq.com/openai/v1/chat/completions');
    const request = JSON.parse(String(init?.body));
    expect(request).toMatchObject({ model: 'openai/gpt-oss-20b', response_format: { type: 'json_schema', json_schema: { strict: true } } });
    expect(JSON.parse(request.messages[1].content).check).toMatchObject({ expected: 1000, observed: 2000 });
    expect(request).not.toHaveProperty('tools');
    expect(String(init?.body)).not.toContain(ownerToken);
  } finally {
    vi.stubEnv('GROQ_API_KEY', undefined);
  }
});

it('answers a typed question and its follow-up using approved evidence', async () => {
  const { id, ownerToken } = await new WorkspaceStore(directory).publish(workspace);
  const route = { params: Promise.resolve({ id }) };
  const first = 'Why was the order counted twice?';
  const answerText = 'The JOIN matches two attempts for the same order.';
  const post = (message: string, history: { question: string; answer: string }[] = []) => assistant.POST(new Request('http://localhost/assistant', {
    method: 'POST', headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message, history }),
  }), route);

  provider.mockResolvedValueOnce(answer({ answer: answerText, references: ['sql:3'], suggestedSql: null }));
  expect(await (await post(first)).json()).toEqual({
    reply: { answer: answerText, suggestedSql: null, evidence: [{ ref: 'sql:3', detail: expect.stringContaining('JOIN settlement_attempts') }] },
  });
  provider.mockResolvedValueOnce(answer({ answer: 'Use EXISTS to preserve eligibility without repeating the order.', references: ['sql:3'], suggestedSql: diagnosis.suggestedSql }));
  const followUp = 'How do I keep only eligible orders?';
  const history = [{ question: first, answer: answerText }];
  expect((await (await post(followUp, history)).json()).reply.suggestedSql).toBe(diagnosis.suggestedSql);
  const payload = JSON.parse(JSON.parse(String(provider.mock.calls[1][1]?.body)).input);
  expect(payload).toMatchObject({ question: followUp, history, evidence: { check: { expected: 1000, observed: 2000 } } });
  expect(JSON.stringify(payload)).not.toContain(ownerToken);
  expect((await post('api key: test-only-private-value')).status).toBe(400);
  expect(provider).toHaveBeenCalledTimes(2);
});

it('rejects malformed or invented evidence, reports a provider failure, and rate-limits requests', async () => {
  const store = new WorkspaceStore(directory);
  const { id, ownerToken } = await store.publish(workspace);
  const route = { params: Promise.resolve({ id }) };
  provider.mockResolvedValueOnce(answer({ ...diagnosis, verified: true }));
  provider.mockResolvedValueOnce(answer({ ...diagnosis, explanation: [{ text: 'Unknown row', references: ['row:settlement_orders:999', 'sql:3'] }] }));
  expect((await assistant.POST(ownedRequest(id, ownerToken), route)).status).toBe(502);
  expect((await assistant.POST(ownedRequest(id, ownerToken), route)).status).toBe(502);
  provider.mockImplementation(async () => answer(diagnosis));
  for (let i = 2; i < assistantWorkspaceLimit; i++) {
    expect((await assistant.POST(ownedRequest(id, ownerToken), route)).status).toBe(200);
  }
  const limited = await assistant.POST(ownedRequest(id, ownerToken), route);
  expect(limited.status).toBe(429);
  expect(Number(limited.headers.get('Retry-After'))).toBeGreaterThan(0);
  expect(provider).toHaveBeenCalledTimes(assistantWorkspaceLimit);

  const second = await store.publish(workspace);
  provider.mockResolvedValueOnce(new Response('private error details', { status: 401 }));
  const failed = await assistant.POST(ownedRequest(second.id, second.ownerToken), { params: Promise.resolve({ id: second.id }) });
  expect(failed.status).toBe(503);
  expect(await failed.text()).not.toContain('private error details');
});

it('keeps unverified transactions and unconfigured assistants independent of the share route', async () => {
  const store = new WorkspaceStore(directory);
  const generic = await store.publish({ ...workspace, verification: { kind: 'transaction-replay' } });
  expect((await assistant.POST(ownedRequest(generic.id, generic.ownerToken), { params: Promise.resolve({ id: generic.id }) })).status).toBe(422);
  const { id, ownerToken } = await store.publish(workspace);
  vi.stubEnv('REPLAYDB_OPENAI_MODEL', undefined);
  try {
    const params = { params: Promise.resolve({ id }) };
    expect((await assistant.POST(ownedRequest(id, ownerToken), params)).status).toBe(503);
    const publicRoute = await import('@/app/api/v1/workspaces/[id]/route');
    const shared = await publicRoute.GET(new Request(`http://localhost/api/v1/workspaces/${id}`), params);
    expect(await shared.json()).toEqual(workspace);
    expect(provider).not.toHaveBeenCalled();
  } finally {
    vi.stubEnv('REPLAYDB_OPENAI_MODEL', 'test-model');
  }
});

it('measures the suggested change on the original fixture and catches incorrect and hardcoded queries', async () => {
  const demo = workspace;
  if (!hasReproduction(demo)) throw new Error('Expected a reproduced demo');
  const fixtures = new Map<number, Awaited<ReturnType<typeof openTransactionFixture>>>();
  const test = (sql: string) => testWorkspaceFix(demo, sql, async (fixture, sql) => {
    const expected = fixture.expected!;
    let database = fixtures.get(expected);
    if (!database) {
      database = fixture.kind === 'aggregate' ? await openFixture(fixture.schema, fixture.rows) : await openTransactionFixture(fixture, fixture.snapshot);
      fixtures.set(expected, database);
    }
    return runViewerQuery(database, sql, expected);
  });
  try {
    const original = await test(demo.query);
    expect(original[0]).toMatchObject({ expected: 1_000, result: { rows: [['2000']], matches: false } });
    const corrected = await test(diagnosis.suggestedSql);
    expect(corrected).toMatchObject([
      { expected: 1_000, result: { rows: [['1000']], matches: true } },
      { expected: 3_478, result: { rows: [['3478']], matches: true } },
    ]);
    const hardcoded = await test('SELECT 1000 AS total');
    expect(hardcoded.map(({ result }) => result?.matches)).toEqual([true, false]);
    const wrong = await test('SELECT SUM(amount) AS total FROM settlement_orders');
    expect(wrong.map(({ result }) => result?.matches)).toEqual([false, false]);
  } finally {
    await Promise.all([...fixtures.values()].map((database) => database.close()));
  }
}, 30_000);
