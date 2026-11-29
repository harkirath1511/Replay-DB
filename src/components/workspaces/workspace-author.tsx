'use client';

import { ArrowUpRight, FlaskConical, Link2, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  CASE_FILE_LIMIT, SQL_LIMIT, demoInput, exampleQuery, identifierPattern, localCaseSchema, schemaInput,
  type LocalCase, type Workspace, type WorkspaceInput, type WorkspaceSchema,
} from '@/lib/workspaces/model';
import { ReproductionCheck, WorkspaceDetails } from './workspace-details';
import { WorkspaceOwner, type PublishedLink } from './workspace-owner';

type Preview = { workspace: Workspace; previewToken: string };
type Seed = Extract<WorkspaceInput['source'], { seed: string }>['seed'];

const cases: { value: Seed; label: string }[] = [
  { value: 'payment-attempts', label: 'One successful and one failed payment' },
  { value: 'matching-statuses', label: 'Two children with matching statuses' },
  { value: 'null-statuses', label: 'Two children with null statuses' },
  { value: 'single-child', label: 'One child (control case)' },
];

function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return <div className="workspace-field"><label htmlFor={id}>{label}</label>{children}</div>;
}

function SchemaFields({ schema, onChange }: { schema: WorkspaceSchema; onChange: (schema: WorkspaceSchema) => void }) {
  const groups = [
    { side: 'parent', title: 'Parent table', fields: [['table', 'Table name'], ['key', 'Primary key'], ['amount', 'Amount column']] },
    { side: 'child', title: 'Child table', fields: [['table', 'Table name'], ['key', 'Primary key'], ['foreignKey', 'Foreign key to parent'], ['status', 'Status column (optional)']] },
  ] as const;
  return groups.map(({ side, title, fields }) => (
    <fieldset className="workspace-schema workspace-fields" key={side}>
      <legend>{title}</legend>
      {fields.map(([key, label]) => {
        const id = `${side}-${key}`;
        const values: Partial<Record<typeof key, string>> = schema[side];
        return (
          <Field key={key} id={id} label={label}>
            <input name={id} id={id} pattern={identifierPattern} maxLength={32} required={key !== 'status'}
              spellCheck={false} autoCapitalize="none" autoCorrect="off" value={values[key] ?? ''}
              onChange={(event) => onChange({ ...schema, [side]: { ...schema[side], [key]: event.target.value } })} />
          </Field>
        );
      })}
    </fieldset>
  ));
}

async function authorAction<T>(body: unknown): Promise<T> {
  const result = await fetch('/api/v1/workspaces', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  const json = await result.json();
  if (!result.ok) throw new Error(json.error || 'ReplayDB could not complete the request.');
  return json as T;
}

export function WorkspaceAuthor() {
  const [schema, setSchema] = useState<WorkspaceSchema>(demoInput.schema);
  const [query, setQuery] = useState(demoInput.query);
  const [check, setCheck] = useState<WorkspaceInput['check']>(demoInput.check);
  const [source, setSource] = useState<Seed | 'local'>(demoInput.source.seed);
  const [localCase, setLocalCase] = useState<LocalCase>();
  const [preview, setPreview] = useState<Preview>();
  const [published, setPublished] = useState<PublishedLink>();
  const [activity, setActivity] = useState('');
  const [error, setError] = useState('');
  const [publishError, setPublishError] = useState('');
  const previewHeading = useRef<HTMLHeadingElement>(null);
  const errorSummary = useRef<HTMLParagraphElement>(null);
  const locked = Boolean(activity);

  function invalidatePreview() {
    setPreview(undefined);
    setError('');
    setPublishError('');
  }

  function cleanSchema() {
    const { status, ...child } = schema.child;
    return { parent: schema.parent, child: { ...child, ...(status ? { status } : {}) } };
  }

  async function importCase(input: HTMLInputElement) {
    const file = input.files?.[0];
    setLocalCase(undefined);
    if (!file) return;
    if (file.size > CASE_FILE_LIMIT) {
      setError('Choose the small synthetic-case JSON file created by the local command.');
      return;
    }
    try {
      const recipe = localCaseSchema.parse(JSON.parse(await file.text()));
      if (input.isConnected && input.files?.[0] === file) setLocalCase(recipe);
    } catch {
      if (input.isConnected && input.files?.[0] === file) {
        setError('This file is not a synthetic case. Choose the JSON export from the local inspection command.');
      }
    }
  }

  async function buildPreview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    invalidatePreview();
    const sourceInput = source === 'local' ? localCase && { local: localCase } : { seed: source };
    if (!sourceInput) {
      setError('Import a synthetic case from the local inspection command first.');
      requestAnimationFrame(() => errorSummary.current?.focus());
      return;
    }
    const fields = new FormData(event.currentTarget);
    const input: WorkspaceInput = {
      title: String(fields.get('title') ?? ''), description: String(fields.get('description') ?? ''),
      schema: cleanSchema(), query, check,
      source: sourceInput,
    };
    setActivity('Generating rows and verifying SQL…');
    try {
      setPreview(await authorAction<Preview>({ action: 'preview', input }));
      requestAnimationFrame(() => previewHeading.current?.focus());
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not verify the workspace.');
      requestAnimationFrame(() => errorSummary.current?.focus());
    } finally {
      setActivity('');
    }
  }

  async function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!preview) return;
    const approved = new FormData(event.currentTarget).get('approved') === 'on';
    setPublishError('');
    setActivity('Publishing the approved preview…');
    try {
      setPublished(await authorAction<PublishedLink>({ action: 'publish', previewToken: preview.previewToken, approved }));
      setPreview(undefined);
      requestAnimationFrame(() => document.getElementById('published-heading')?.focus());
    } catch (error) {
      setPublishError(error instanceof Error ? error.message : 'Could not publish the workspace.');
    } finally {
      setActivity('');
    }
  }

  return (
    <main className="shell page-container workspace-page">
      <header className="workspace-intro workspace-intro-action">
        <div>
          <h1>Shareable <em>Workspaces.</em></h1>
          <p className="page-subtitle">Verify a SQL result bug with fictional data and send a link your teammate can run.</p>
        </div>
        <Link href="/workspaces/demo" className="button outline" prefetch={false}>Open public demo <ArrowUpRight size={16} aria-hidden="true" /></Link>
      </header>

      <div className="workspace-layout workspace-author-layout">
        <section className="workspace-panel" aria-labelledby="draft-heading">
          <h2 id="draft-heading">Create a reproduction</h2>
          <form method="post" className="workspace-stack" aria-labelledby="draft-heading" onSubmit={buildPreview} onChange={invalidatePreview}>
            <fieldset className="workspace-stack workspace-unframed" disabled={locked}>
              <legend className="sr-only">Reproduction settings</legend>
              <Field id="workspace-title" label="Public title">
                <input name="title" id="workspace-title" required maxLength={100} defaultValue={demoInput.title} />
              </Field>
              <Field id="workspace-description" label="Public bug description">
                <textarea name="description" id="workspace-description" rows={3} required maxLength={700} defaultValue={demoInput.description} />
              </Field>

              <Field id="source-case" label="Source case">
                <select name="source" id="source-case" value={source} onChange={(event) => {
                  setSource(event.target.value as Seed | 'local');
                  setLocalCase(undefined);
                }}>
                  {cases.map(({ value, label }) => <option key={value} value={value}>Seeded demo — {label}</option>)}
                  <option value="local">Import a local synthetic case</option>
                </select>
              </Field>
              {source === 'local' && (
                <Field id="case-file" label="Synthetic case file">
                  <input name="caseFile" type="file" id="case-file" accept=".json,application/json" aria-describedby="case-help"
                    onChange={(event) => void importCase(event.currentTarget)} />
                  <p id="case-help" className="workspace-note">Import the JSON from <code>npm run workspace:inspect</code>. It contains only the relationship pattern.</p>
                  {localCase && <p className="workspace-note" role="status">Synthetic case loaded.</p>}
                </Field>
              )}

              <p className="workspace-note">Choose two public table names and a one-to-many relationship. Use fictional lowercase names and leave the status column blank when it is irrelevant.</p>
              <SchemaFields schema={schema} onChange={setSchema} />

              <Field id="result-check" label="Expected result">
                <select name="check" id="result-check" value={check} onChange={(event) => setCheck(event.target.value as WorkspaceInput['check'])}>
                  <option value="sum-parent-once">Sum the parent amount once</option>
                  <option value="count-parent-once">Count the parent row once</option>
                </select>
                <p className="workspace-note">ReplayDB checks that two matching children double the result and that the same query returns the expected result with one child.</p>
              </Field>

              <Field id="failing-query" label="Failing SQL query">
                <textarea name="query" id="failing-query" rows={6} className="workspace-sql" required maxLength={SQL_LIMIT}
                  aria-describedby="query-help" spellCheck={false} autoCapitalize="none" autoCorrect="off"
                  value={query} onChange={(event) => setQuery(event.target.value)} />
                <p className="workspace-note" id="query-help">Use SUM of the parent amount or COUNT of the parent key with an INNER or LEFT JOIN. A child status filter can use IS NULL, IS NOT NULL, or a fictional status such as <code>sample_a</code>.</p>
              </Field>
              <div className="workspace-actions">
                <button type="button" className="button subtle" onClick={() => {
                  invalidatePreview();
                  const result = schemaInput.safeParse(cleanSchema());
                  if (result.success) setQuery(exampleQuery(result.data, check));
                  else setError('Complete the parent and child schema before generating example SQL.');
                }}>Use example SQL</button>
              </div>

              <div className="workspace-actions">
                <button className="button orange" type="submit"><FlaskConical size={16} aria-hidden="true" /> Verify and preview</button>
              </div>
            </fieldset>
          </form>
          {error && <p className="workspace-feedback workspace-error" role="alert" tabIndex={-1} ref={errorSummary}>{error}</p>}
          <p className="workspace-status" role="status">{activity}</p>
        </section>

        <div className="workspace-stack">
          {published && <WorkspaceOwner key={published.id} published={published} />}
          {preview ? (
            <section className="workspace-panel workspace-stack" aria-labelledby="preview-heading">
              <h2 id="preview-heading" tabIndex={-1} ref={previewHeading}><ShieldCheck size={19} aria-hidden="true" /> Review for publication</h2>
              <div>
                <h3>{preview.workspace.title}</h3>
                <p className="workspace-note">{preview.workspace.description}</p>
              </div>
              <ReproductionCheck workspace={preview.workspace} />
              <WorkspaceDetails workspace={preview.workspace} />
              <div><h3>Failing SQL</h3><pre>{preview.workspace.query}</pre></div>
              <details className="workspace-disclosure">
                <summary>Exact link payload</summary>
                <pre>{JSON.stringify(preview.workspace, null, 2)}</pre>
              </details>
              <form method="post" className="workspace-stack" aria-labelledby="preview-heading" onSubmit={publish}>
                <div className="workspace-approval">
                  <input id="approve-share" name="approved" type="checkbox" required />
                  <label htmlFor="approve-share">I reviewed the description, schema names, fictional rows, SQL and literals, and check. Anyone with the link may see this preview.</label>
                </div>
                <div className="workspace-actions">
                  <button type="submit" className="button dark" disabled={locked}><Link2 size={16} aria-hidden="true" /> Publish workspace</button>
                </div>
                {publishError && <p className="workspace-feedback workspace-error" role="alert">{publishError}</p>}
              </form>
            </section>
          ) : !published && (
            <section className="workspace-panel workspace-stack" aria-labelledby="before-sharing-heading">
              <h2 id="before-sharing-heading">Before you share</h2>
              <p className="workspace-note">Verification creates a fresh database with one fictional parent and two child rows. You’ll review the exact link contents before publication.</p>
              <p className="workspace-note">For a private PostgreSQL database, run the local inspector and import its synthetic case. Enter only text and schema names you can share.</p>
            </section>
          )}
          {!published && <WorkspaceOwner />}
        </div>
      </div>
    </main>
  );
}
