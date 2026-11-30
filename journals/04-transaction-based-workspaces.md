# Journal 4 — Transaction-Based Workspaces

**Course:** UCS503 — Software Engineering\
**Project:** ReplayDB: Temporal Database Debugging and Time-Travel Replay System\
**Student:** Jaskirat Singh

This entry records two issues with preparing a transaction replay for another developer.

## Bug 1 — Creating a workspace required manual schema entry

**Problem encountered.** To share a transaction, the original form asked for table names, key columns, a failing query, and the expected result. The author had to gather that information before they could create a preview.

**Cause.** The form started from a manually defined example. It had no way to start from a transaction already captured by ReplayDB.

**Resolution.** The author now selects a transaction from a single ReplayDB transaction list. ReplayDB uses the captured changes and available relationship metadata to create fictional before and after rows, display the joins it can recover, and generate starter SQL. The author reviews the generated data before publishing it.

**Result.** Selecting Tx 112 produced a two-table workspace with a join. The starter query returned zero rows in the before snapshot and one row in the after snapshot.

## Bug 2 — The example did not exercise a join failure

**Problem encountered.** The guided example showed a changed record, which left the workspace's join behavior untested in the demo.

**Cause.** The original scenario centered on a single record update. Its result did not depend on joining the affected data across several tables.

**Resolution.** A settlement incident now spans users, accounts, settlement attempts, and settlement rollups. The workspace includes a query that demonstrates the incorrect total and a corrected query for comparison.

**Result.** The generated preview for Tx 402 showed an expected total of ₹1,000 and an actual total of ₹2,000. The corrected query returned ₹1,000.
