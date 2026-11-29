import { readFile, writeFile } from 'node:fs/promises';
import postgres from 'postgres';
import { z } from 'zod';
import { identifier, schemaInput, type LocalCase } from '../src/lib/workspaces/model';

const sourceConfig = z.object({
  postgresSchema: identifier,
  relationship: schemaInput,
  parentKey: z.string().min(1).max(128),
}).strict();

class InspectionError extends Error {}

async function inspect(connection: string, config: z.infer<typeof sourceConfig>) {
  const client = postgres(connection, { max: 1, connect_timeout: 4, onnotice() {} });
  try {
    const { parent, child } = config.relationship;
    const [summary] = await client.begin('isolation level repeatable read read only', async (sql) => {
      await sql`SET LOCAL statement_timeout = '2s'`;
      await sql`SET LOCAL lock_timeout = '500ms'`;
      await sql`SET LOCAL search_path = pg_catalog`;
      const status = child.status ? sql`c.${sql(child.status)}::text` : sql`NULL::text`;
      // Return only counts and comparisons. The source key, amount, and status
      // values never leave PostgreSQL in the result of this statement.
      return sql<{
        parents: number;
        children: number;
        unique_children: number;
        null_statuses: number;
        distinct_statuses: number;
        confirmed: boolean | null;
      }[]>`
        WITH selected_parent AS MATERIALIZED (
          SELECT ${sql(parent.key)} AS key, ${sql(parent.amount)}::numeric AS amount
          FROM ${sql(`${config.postgresSchema}.${parent.table}`)}
          WHERE ${sql(parent.key)} = ${config.parentKey}
          LIMIT 2
        ), selected_children AS MATERIALIZED (
          SELECT c.${sql(child.key)} AS key, ${status} AS status
          FROM ${sql(`${config.postgresSchema}.${child.table}`)} AS c
          JOIN selected_parent AS p ON p.key = c.${sql(child.foreignKey)}
          LIMIT 3
        )
        SELECT (SELECT count(*) FROM selected_parent)::int AS parents,
          count(*)::int AS children,
          count(DISTINCT c.key)::int AS unique_children,
          count(*) FILTER (WHERE c.status IS NULL)::int AS null_statuses,
          count(DISTINCT c.status)::int AS distinct_statuses,
          sum(p.amount) = 2 * (SELECT sum(amount) FROM selected_parent)
            AND sum(p.amount) <> (SELECT sum(amount) FROM selected_parent) AS confirmed
        FROM selected_parent AS p CROSS JOIN selected_children AS c`;
    });

    if (summary.parents !== 1 || summary.children < 1 || summary.children > 2 || summary.unique_children !== summary.children) {
      throw new InspectionError('Select one unique parent with one or two children with distinct, non-null keys.');
    }

    let pattern: LocalCase['pattern'];
    if (summary.children === 1) pattern = summary.null_statuses ? 'single-null' : 'single';
    else if (summary.null_statuses === 2) pattern = 'both-null';
    else if (summary.null_statuses === 1) pattern = 'one-null';
    else pattern = summary.distinct_statuses === 1 ? 'same' : 'different';

    return { recipe: { version: 1, pattern } satisfies LocalCase, confirmed: summary.confirmed === true };
  } finally {
    await client.end({ timeout: 2 });
  }
}

async function main() {
  const [input, output] = process.argv.slice(2);
  const connection = process.env.REPLAYDB_SOURCE_URL;
  if (!input || !output || !connection) {
    throw new InspectionError('Set REPLAYDB_SOURCE_URL and run npm run workspace:inspect -- source-config.json synthetic-case.json.');
  }
  const config = sourceConfig.safeParse(JSON.parse(await readFile(input, 'utf8')));
  if (!config.success) throw new InspectionError('The local source configuration does not match the documented format.');
  const { recipe, confirmed } = await inspect(connection, config.data);
  await writeFile(output, JSON.stringify(recipe, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  console.log(confirmed
    ? 'Source confirmed locally. The unfiltered selected join doubled the source amount. Synthetic case written.'
    : 'The unfiltered selected join did not confirm a source failure. Synthetic case written.');
}

main().catch((error: unknown) => {
  console.error(error instanceof InspectionError ? error.message : 'Inspection failed. Check the local configuration, read-only database access, and unused output path.');
  process.exitCode = 1;
});
