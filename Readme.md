# ReplayDB - Temporal Database Debugging & Replay System

ReplayDB is a time-travel database debugger and forensic analysis platform designed for PostgreSQL, implemented using **Next.js 15 (App Router)** and **TypeScript**.

It captures granular row-level mutations into an immutable temporal ledger (`replaydb.replay_events`), provides deterministic forward/backward state reconstruction, field-level deep diffing, cross-table transaction blast-radius inspection, and counterfactual "what-if" branching.

---

## Key Features

1. **INVESTIGATE (Temporal Forensics)**:
   - **Row-Level Lineage**: Complete chronological history of any record from insertion to current state or deletion.
   - **Visual Deep Diff**: Color-coded field differential highlighting added, modified, and deleted attributes.
   - **Transaction Blast-Radius Inspector**: Cross-table mutation correlation showing all row operations executed within the same atomic PostgreSQL transaction (`pg_current_xact_id()`).

2. **REPLAY (Deterministic Time-Travel Reconstruction)**:
   - **Temporal Scrubbing**: Interactive timeline scrubber to inspect table or record states at any microsecond timestamp $T$.
   - **Deterministic Fold Engine**: Mathematically verifies and reconstructs states without modifying upstream business data.

3. **BRANCH (Counterfactual Sandbox)**:
   - **Transaction Omission**: Reconstruct alternative timelines by skipping buggy or rogue transactions (e.g., skip Tx 402).
   - **Side-by-Side Divergence Preview**: Directly compare actual corrupted reality against the hypothetical clean state.

4. **Academic 5-Step Evaluation Workflow**:
   - Turnkey interactive demo implementing the master verification flow from `PLAN.md`:
     1. Normal Operations (Alice created, balances $500 -> $750 -> $1,000)
     2. Silent Bug Injection (Rogue batch migration Tx 402 corrupts Alice's balance to -$5,000)
     3. Forensic Discovery (Examine Tx 402 blast-radius and deep visual diff)
     4. Point-in-Time Replay (Scrub back to before Tx 402 to observe the pristine $1,000 balance)
     5. Counterfactual Branch (Omit Tx 402 to verify that the account state remains intact)

---

## Tech Stack

- **Framework**: Next.js 15+ (App Router)
- **Language**: TypeScript 5+ (Strict type safety)
- **Styling**: Tailwind CSS & Lucide Icons
- **Database Layer**: Dual-mode adapter supporting live PostgreSQL 15+ (`postgres.js`) and embedded deterministic temporal ledger for instant turnkey evaluation
- **Testing**: Vitest (`tests/unit/reconstruction.test.ts`)

---

## Quick Start

### 1. Install Dependencies
```bash
npm install
```

### 2. Run the Unit Test Suite
```bash
npm test
```
All 7 unit tests test deterministic state folding, field diff calculations, counterfactual transaction exclusion, and cross-table transaction grouping.

### 3. Run Development Server
```bash
npm run dev
```
Open [http://localhost:3000](http://localhost:3000) in your browser.

### 4. Build for Production
```bash
npm run build
npm start
```

---

## Docker Setup (PostgreSQL with High-Precision Transaction Tracking)

To launch the containerized PostgreSQL 17 database with pre-configured schemas and capture triggers:

```bash
docker compose up -d
```

Connection details:
- Host: `localhost:5433` (or `5432`)
- Database: `replaydb`
- User: `replay_admin`
- Password: `replay_password_secure`

---

## REST API Overview

- `GET /api/v1/management/tables` — List monitored tables and event statistics
- `POST /api/v1/management/tables/:table/attach` — Attach capture triggers
- `DELETE /api/v1/management/tables/:table/detach` — Detach capture triggers
- `GET /api/v1/history/events` — Query historical ledger with filters
- `GET /api/v1/history/records/:table/:pk` — Full chronological record lifecycle
- `GET /api/v1/history/records/:table/:pk/diff` — Field-level deep diff
- `GET /api/v1/replay/records/:table/:pk?asOf=...` — Reconstruct record state at timestamp $T$
- `GET /api/v1/replay/tables/:table?asOf=...` — Reconstruct entire table at timestamp $T$
- `GET /api/v1/transactions/:txId` — Multi-table operations within transaction
- `GET /api/v1/transactions/correlate?nearTxId=...&windowMs=...` — Temporal correlation
- `POST /api/v1/branches` — Define counterfactual branch omitting transactions
- `GET /api/v1/branches/:id/state/:table` — Reconstruct state in counterfactual branch
- `POST /api/v1/demo` — Turnkey demo runner (seed, inject bug, custom mutation)
## Frontend experience

The homepage combines an ivory, sage, and orange editorial design with a lightweight animated CSS 3D temporal sculpture. The responsive Replay Studio connects directly to the existing API and includes:

- Table and record selection, event scrubbing, and replay playback.
- Reconstructed record attributes and field-level before/after changes.
- Cross-table transaction context and searchable event history (the latest 200 loaded events, with up to 30 search results displayed).
- Incident simulation, baseline reset, and custom mutations with validation feedback.
- Counterfactual branches compared at the selected event timestamp, rather than implicitly at the latest state.
- Keyboard-accessible dialogs, focus restoration, visible focus indicators, and reduced-motion support.

Run `npm install` and `npm run dev`, then open the workspace from the homepage. The embedded demo works without PostgreSQL; its state is temporary and resets when the server restarts. The connection indicator distinguishes demo mode from a connected PostgreSQL instance. Use the **Reset demo** and **Simulate an incident** controls to explore the seeded scenario. Select transaction 402 on the timeline, then **Create a branch** to compare that moment without transaction 402. Later transactions can reintroduce values through their full row snapshots, so comparisons depend on the selected moment and omitted transactions.

The visual redesign adds no production dependencies or remote image/font requirements.

## Shareable Database Workspaces

Use Node.js 22 or newer. Run `npm ci` and `npm run dev`, then open **Workspaces** from the navigation or visit `/workspaces`. The entire seeded workflow runs without a PostgreSQL service. For a production build, run `npm run build` followed by `npm start`.

1. Choose a seeded case or import a synthetic case from the local inspector. Enter the public table and column names, select the parent key and matching child foreign key, and supply the failing SQL. **Use example SQL** fills in a query for the selected schema.
2. Select **Verify and preview**. ReplayDB creates a fresh in-memory PostgreSQL database using PGlite and runs the query. To verify a duplicate join, the query must return twice the expected sum or count with two matching children and the expected result when one child is removed.
3. Review the schema, rows, SQL and literals, description, and check. **Exact link payload** shows the full published document. Approve the preview and publish it. Share the workspace URL and save the private owner key separately. **Manage a published link** accepts both to revoke the URL later.
4. A recipient opens the URL and selects **Run Query**. They can edit and rerun the SQL or select **Reset** to reopen the original query on a fresh database. Browser changes are local to each tab. The published starting point is immutable.

The public demo at `/workspaces/demo` has one ₹1,000 order with one successful and one failed attempt. Run the original query to get ₹2,000, then select **Load corrected SQL** and run it to get ₹1,000. The correction filters the joined attempts to successful payments.

### Supported reproductions

This version covers aggregate overcounting from one parent joined to two matching children. The fixture has an integer primary key on each table, a required child foreign key, a numeric parent amount, and an optional nullable text status. The author query supports `SUM` of the parent amount or `COUNT` of the parent key with an `INNER JOIN` or `LEFT JOIN` on those keys. An optional child status filter can check for null or compare against `success`, `failed`, `sample_a`, or `sample_b`. Advanced schemas, composite keys, arbitrary author SQL, and other bug classes are outside this version's scope.

The recipient can try read-only `SELECT` statements with joins, subqueries, common aggregates, and nonrecursive CTEs. Each tab runs PostgreSQL WASM in its own in-memory Web Worker. The runner limits SQL to 4,096 characters, output to 50 rows and 32 KiB, and each query to three seconds. Its reset stops the worker and discards the browser database.

### Inspect a private PostgreSQL case locally

Use a read-only role with access to the specific tables. Set `REPLAYDB_SOURCE_URL` in your local shell for the inspector process. Keep that credential out of the web server environment. Save a private configuration file outside version control, using the names and key from the source database. The following shows the file format using fictional names and a fictional key.

```json
{
  "postgresSchema": "public",
  "relationship": {
    "parent": { "table": "orders", "key": "id", "amount": "total_amount" },
    "child": { "table": "attempts", "key": "id", "foreignKey": "order_id", "status": "result" }
  },
  "parentKey": "42"
}
```

```bash
npm run workspace:inspect -- source-config.json synthetic-case.json
```

The command runs fixed, parameterized reads in a read-only transaction with a two-second statement limit. It selects one parent and up to three matching children so it can reject larger cases. Its export contains only a version and a relationship pattern, including status equality or nulls when a status column was selected. Import that export in the author form. The application generates new IDs, amounts, and fictional status values for the public schema you enter. Use the generated status labels in the failing query instead of source literals.

The inspector prints **Source confirmed locally** only when its fixed, unfiltered join doubles the selected source amount. The shared document reports **Reproduced on generated data**. The source evidence stays with the author, and the local result does not confirm an authored query that adds a status filter.

### Storage and privacy

The web server verifies only the generated fixture. The recipient's query runs entirely in the browser. The share URL contains a random 192-bit identifier. The approved document contains the bug title and description, schema, synthetic rows, failing query, expected total, and generated verification results. It excludes local source configuration, source evidence, and owner credentials. Anyone with the URL can read or copy the approved document. Revocation prevents new retrievals from ReplayDB.

Published workspaces persist across server restarts in `.replaydb-workspaces/` by default. Set `REPLAYDB_WORKSPACE_DIR` to an absolute path on a writable persistent volume for deployment. Keep it outside directories served as static files. The server stores a hash of each owner key alongside its document. The key itself is shown on publication. Unpublished previews expire after 15 minutes and are held in the verification process, so keep preview and publish requests on the same server process.

For a public share host, run the web app in standalone mode without connecting the existing ReplayDB ledger routes to a private database. Source inspection uses the separate local command. Keep source schema names, identifying strings, credentials, and private SQL out of the author form, including the title and description.

Run `npm test` to exercise real PostgreSQL WASM reproduction and corrections, the single-child control, generated keys and constraints, unsupported inputs, publication approval, owner revocation, and independent viewer databases.
