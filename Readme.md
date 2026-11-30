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

1. Select a transaction from ReplayDB’s built-in transaction history. **Load more transactions** shows older entries.
2. Select **Create workspace preview**. ReplayDB generates fictional tables and rows, before and after snapshots, the ordered changes, discovered relationships, and starter SQL.
3. Review the data and query context. **Exact link payload** shows the full document before you approve and publish it. Share the URL and save the private owner key separately. **Manage a published link** accepts both to revoke the URL later.
4. A recipient opens the URL, switches between **Before transaction** and **After transaction**, and selects **Run Query**. They can edit and rerun the SQL in their own tab. **Reset** restores the original SQL and after snapshot.

### Joined settlement demo

In Workspaces, select **Simulate joined incident** to run and select transaction 402. It inserts a failed payment retry and updates a stored settlement total. The batch query joins orders, payment attempts, and merchants. It checks for a captured payment, filters inactive merchants and pending orders, and doubles one eligible order because both attempts reach the aggregate.

On the resulting link, run the original SQL before the transaction to get ₹1,000 and after it to get ₹2,000. **Load corrected SQL** uses an existence check for the captured payment and returns ₹1,000 after the retry. PostgreSQL runs both versions on the fictional data.

### Replay scope

Generic links are labeled **Transaction replay**. They preserve captured changes, nulls, and matching keys on fictional values. ReplayDB discovers direct single-column foreign keys and qualified equality predicates in simple captured `JOIN ... ON` clauses. It marks illustrative rows generated for read-only tables whose records were outside the capture. Original SQL literals, later report queries, business expectations, and other join forms can require separate evidence. The starter SQL lets a developer inspect the generated relations in the browser. Existing published aggregate workspaces remain readable.

The generator supports up to 40 captured changes, 10 tables, 24 columns per table, and 30 relationships per replay. The recipient's read-only PostgreSQL worker supports basic `SELECT` statements, joins, subqueries, aggregates, and nonrecursive CTEs. Each run is limited to three seconds, 50 result rows, and 32 KiB of output.

### Storage and privacy

The approved document contains synthetic table and column names, fictional snapshots and changes, available relationship context, and generated SQL. The source transaction ID, original schema and column names, original SQL text, raw rows, and owner keys stay outside the shared document. Anyone with the random 192-bit URL can read or copy the approved document. Revocation prevents new retrievals from ReplayDB.

Published workspaces persist across server restarts. For a local or self-hosted server, ReplayDB writes to `.replaydb-workspaces/` and uses the server account’s local application data folder if the project directory is unavailable. Set `REPLAYDB_WORKSPACE_DIR` to an absolute path on a writable persistent volume for a self-hosted deployment. Keep it outside directories served as static files.

On Vercel, connect a **private Vercel Blob store** to the project and enable it for the deployment environments you use. Redeploy so the function receives `BLOB_STORE_ID` for OIDC access or `BLOB_READ_WRITE_TOKEN`. ReplayDB saves previews privately so approval can finish on another function instance. Approvals expire after 15 minutes and Blob automatically removes the private drafts. Published records contain the hash of the owner key. Reads bypass Blob’s cache so a revoked link stops opening immediately. [Vercel private Blob setup](https://vercel.com/docs/vercel-blob/private-storage)

Run `npm test` to exercise the joined incident, snapshot reconstruction, synthetic keys, publication approval, owner revocation, and isolated viewer databases.

### AI bug assistant

Copy `.env.example` to `.env.local` and set the server-side `GROQ_API_KEY`. Groq defaults to `openai/gpt-oss-20b`. To change it, set `REPLAYDB_GROQ_MODEL` to a model that supports strict Structured Outputs. An existing `OPENAI_API_KEY` and `REPLAYDB_OPENAI_MODEL` configuration still works when the Groq key is absent. Restart the local server or set the variables in the relevant Vercel environment and redeploy. [Groq Structured Outputs](https://console.groq.com/docs/structured-outputs)

1. Open **Workspaces**, select **Simulate joined incident**, and create a preview for the selected transaction. The reproduction shows ₹2,000 observed and ₹1,000 expected.
2. Review and publish the synthetic workspace. Open the **Chat with AI** icon, type a question, and press **Send** or Enter. Use **Explain This Bug** for a starter question. To return later, use **Open as author or revoke a link** with the share URL and its private owner key.
3. When a reply suggests SQL, open **Compare SQL** and select **Test Suggested Fix** to run it in two isolated browser databases. The first uses the published fixture and the original reproduction rule. The second changes the amount and adds a distinct eligible order with the same amount. A constant or a `SUM(DISTINCT amount)` workaround can pass the first case and fail the second. Both checks must pass for ReplayDB to report success.

The server authorizes each model call with the owner key and loads only the approved, published workspace. The model receives its relevant synthetic schema, fictional rows, reviewed failing SQL, and measured result and expectation. The request excludes original database rows, transaction logs, unpublished previews, author descriptions, stored correction SQL, workspace IDs, and owner keys. The adapter requests Structured Outputs without model tools. OpenAI requests use `store: false`. ReplayDB validates the response and resolves references against the evidence it sent. A suggestion's pass or fail comes from the browser sandbox.

Chat sends the current question and up to three recent exchanges for follow-ups. ReplayDB keeps the conversation in the author's tab. Use synthetic details in your questions. The assistant is available for verified reproductions. Recipients can run and edit SQL without making an AI request. Model calls time out after 12 seconds at the provider. ReplayDB allows up to six calls per workspace and 12 per minute across the service. Vercel instances share the limit through the private Blob store. A local server applies the limit in its process.
