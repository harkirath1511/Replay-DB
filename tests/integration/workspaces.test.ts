import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { openFixture } from '@/lib/workspaces/database';
import { generateFixture } from '@/lib/workspaces/fixture';
import { demoFix, demoInput, exampleQuery, type WorkspaceInput } from '@/lib/workspaces/model';
import { newToken, WorkspaceStore } from '@/lib/workspaces/store';
import { loadDemoWorkspace, verifyWorkspace } from '@/lib/workspaces/verify';
import { runViewerQuery } from '@/lib/workspaces/viewer-query';

describe('generated SQL reproductions', () => {
  it('runs the public demo and its corrected SQL against real PostgreSQL WASM', async () => {
    const demo = await loadDemoWorkspace();
    expect(demo.rows.children.map((child) => child.status)).toEqual(['success', 'failed']);
    expect(demo.check.expected).toBe(1_000);
    expect(demo.verification).toEqual({ kind: 'generated', actual: 2_000, singleChildActual: 1_000 });
    const database = await openFixture(demo.schema, demo.rows);
    try {
      expect(Number((await database.query<{ total: string }>(demoFix)).rows[0].total)).toBe(1_000);
    } finally {
      await database.close();
    }
  }, 20_000);

  it('preserves keys and status equality with different fictional IDs and amounts', async () => {
    const schema = {
      parent: { table: 'invoices', key: 'invoice_key', amount: 'subtotal' },
      child: { table: 'attempts', key: 'attempt_key', foreignKey: 'invoice_id', status: 'outcome' },
    };
    // The local export contains only the fact that both source statuses matched.
    const input: WorkspaceInput = {
      ...demoInput, schema, source: { local: { version: 1, pattern: 'same' } },
      query: `${exampleQuery(schema).slice(0, -1)} WHERE c.outcome = 'sample_a';`,
    };
    const fixture = generateFixture(input);
    expect(fixture.children.every((child) => child.foreignKey === fixture.parent.key && child.status === 'sample_a')).toBe(true);
    expect(new Set(fixture.children.map((child) => child.key)).size).toBe(2);
    expect(JSON.stringify(fixture)).not.toMatch(/private-status|"key":7\b|"amount":82\b/);

    for (const sample of [{ key: 100_050, amount: 243 }, { key: 200_450, amount: 735 }]) {
      const rows = generateFixture(input, sample);
      const workspace = await verifyWorkspace(input, rows);
      expect(workspace.verification.actual).toBe(sample.amount * 2);
      const control = await openFixture(schema, { ...rows, children: rows.children.slice(0, 1) });
      const database = await openFixture(schema, rows);
      try {
        const fixed = 'SELECT SUM(p.subtotal) AS total FROM invoices p WHERE EXISTS (SELECT 1 FROM attempts c WHERE c.invoice_id = p.invoice_key);';
        expect(Number((await database.query<{ total: string }>(fixed)).rows[0].total)).toBe(sample.amount);
        expect(Number((await control.query<{ total: string }>(input.query)).rows[0].total)).toBe(sample.amount);
        await expect(database.query('INSERT INTO attempts VALUES ($1, $2, $3)', [99, 404, 'sample_a'])).rejects.toMatchObject({ code: '23503' });
      } finally {
        await Promise.all([control.close(), database.close()]);
      }
    }
  }, 25_000);

  it('rejects unsupported SQL and patterns that fail to reproduce', async () => {
    await expect(verifyWorkspace({ ...demoInput, query: 'SELECT 2000' })).rejects.toMatchObject({ status: 400 });
    await expect(verifyWorkspace({ ...demoInput, query: `${demoInput.query} -- secret` })).rejects.toMatchObject({ status: 400 });
    await expect(verifyWorkspace({ ...demoInput, query: demoFix.replace('success', 'private-status') })).rejects.toMatchObject({ status: 400 });
    await expect(verifyWorkspace({ ...demoInput, query: demoInput.query.replace('p.id', 'p.amount') })).rejects.toMatchObject({ status: 400 });
    await expect(verifyWorkspace({ ...demoInput, source: { seed: 'single-child' } })).rejects.toMatchObject({ status: 422 });
    await expect(verifyWorkspace({ ...demoInput, query: demoFix })).rejects.toMatchObject({ status: 422 });

    const nullQuery = `${demoInput.query.slice(0, -1)} WHERE c.status IS NULL;`;
    const result = await verifyWorkspace({ ...demoInput, source: { seed: 'null-statuses' }, query: nullQuery });
    expect(result.rows.children.map((child) => child.status)).toEqual([null, null]);
    expect(result.verification.actual).toBe(result.check.expected * 2);
  }, 20_000);

  it('verifies count overcounting when the author selects the count check', async () => {
    const check = 'count-parent-once';
    await expect(verifyWorkspace({ ...demoInput, check })).rejects.toMatchObject({ status: 400 });
    const workspace = await verifyWorkspace({ ...demoInput, check, query: exampleQuery(demoInput.schema, check) });
    expect(workspace.check).toEqual({ kind: check, expected: 1 });
    expect(workspace.verification).toEqual({ kind: 'generated', actual: 2, singleChildActual: 1 });
  }, 20_000);

  it('keeps separate viewer databases independent and bounds editable SELECT results', async () => {
    const workspace = await loadDemoWorkspace();
    const first = await openFixture(workspace.schema, workspace.rows);
    const second = await openFixture(workspace.schema, workspace.rows);
    try {
      const expected = workspace.check.expected;
      expect(await runViewerQuery(first, demoFix, expected)).toEqual({
        columns: ['total'], rows: [['1000']], matches: true, truncated: false,
      });
      expect(await runViewerQuery(second, workspace.query, expected)).toEqual({
        columns: ['total'], rows: [['2000']], matches: false, truncated: false,
      });
      await expect(runViewerQuery(first, 'SELECT 1000; SELECT 2000', expected)).rejects.toThrow('one SELECT');
      await expect(runViewerQuery(first, "SELECT repeat('a', 1000000000)", expected)).rejects.toThrow('basic aggregates');
      await expect(runViewerQuery(first, 'WITH removed AS (DELETE FROM orders RETURNING id) SELECT * FROM removed', expected)).rejects.toThrow();
      expect((await runViewerQuery(first, 'SELECT 1000.000000000000001', expected)).matches).toBe(false);
      expect((await runViewerQuery(first, "SELECT '1000'", expected)).matches).toBe(false);

      const crossJoins = ['b', 'c', 'd', 'e', 'f'].map((alias) => `CROSS JOIN payment_attempts ${alias}`).join(' ');
      const result = await runViewerQuery(first, `SELECT a.id FROM payment_attempts a ${crossJoins}`, expected);
      expect(result.rows).toHaveLength(50);
      expect(result.truncated).toBe(true);
      expect((await runViewerQuery(second, workspace.query, expected)).rows).toEqual([['2000']]);
    } finally {
      await Promise.all([first.close(), second.close()]);
    }
  }, 20_000);
});

describe('workspace publishing API', () => {
  let directory: string;
  let post: typeof import('@/app/api/v1/workspaces/route').POST;
  let item: typeof import('@/app/api/v1/workspaces/[id]/route');

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'replaydb-workspaces-'));
    vi.stubEnv('REPLAYDB_WORKSPACE_DIR', directory);
    post = (await import('@/app/api/v1/workspaces/route')).POST;
    item = await import('@/app/api/v1/workspaces/[id]/route');
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await rm(directory, { recursive: true, force: true });
  });

  const request = (body: unknown) => new Request('http://localhost/api/v1/workspaces', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });

  it('publishes only the exact approved preview, persists it, and restricts revocation to the owner', async () => {
    expect((await post(request({ action: 'publish', approved: true, previewToken: newToken() }))).status).toBe(403);
    expect((await post(request({ action: 'preview', input: { ...demoInput, query: demoFix } }))).status).toBe(422);
    expect((await post(request({ action: 'preview', input: { ...demoInput, title: 'a'.repeat(17_000) } }))).status).toBe(413);
    const preview = await post(request({ action: 'preview', input: demoInput }));
    expect(preview.status).toBe(200);
    const { workspace, previewToken } = await preview.json();
    expect((await post(request({ action: 'publish', previewToken, approved: false }))).status).toBe(403);
    expect((await post(request({ action: 'publish', previewToken, approved: true, workspace: { ...workspace, title: 'Changed' } }))).status).toBe(400);

    const results = await Promise.all([true, true].map((approved) => post(request({ action: 'publish', previewToken, approved }))));
    expect(results.map((response) => response.status).sort()).toEqual([201, 403]);
    const { id, ownerToken } = await results.find((response) => response.status === 201)!.json();
    expect(id).toMatch(/^[\w-]{32}$/);
    expect(ownerToken).not.toBe(id);
    expect(await new WorkspaceStore(directory).get(id)).toEqual(workspace);

    const route = { params: Promise.resolve({ id }) };
    const href = `http://localhost/api/v1/workspaces/${id}`;
    const opened = await item.GET(new Request(href), route);
    expect(opened.headers.get('cache-control')).toBe('no-store');
    expect(await opened.json()).toEqual(workspace);
    const remove = (token?: string) => item.DELETE(new Request(href, {
      method: 'DELETE', headers: token ? { Authorization: `Bearer ${token}` } : {},
    }), route);
    expect((await remove()).status).toBe(404);
    expect((await remove(id)).status).toBe(404);
    expect((await remove(ownerToken)).status).toBe(200);
    expect((await item.GET(new Request(href), route)).status).toBe(404);
    expect(await new WorkspaceStore(directory).get(id)).toBeNull();
  }, 20_000);
});
