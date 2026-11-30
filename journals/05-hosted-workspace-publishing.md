# Journal 5 — Hosted Workspace Publishing

**Course:** UCS503 — Software Engineering\
**Project:** ReplayDB: Temporal Database Debugging and Time-Travel Replay System\
**Student:** Tilak Raj

This entry records two issues that surfaced while testing the workspace flow on Vercel Preview.

## Bug 1 — A reviewed workspace failed to publish on Vercel

**Problem encountered.** The author could generate and approve a preview for Tx 112. Clicking **Publish workspace** returned a generic error, and the deployment log showed an HTTP 500 response.

**Cause.** The publishing code tried to save the workspace to the function's local filesystem. Each Vercel function instance has its own temporary scratch space, and the application directory is read-only.

**Resolution.** The hosted app now saves the short-lived preview and approved workspace to private Vercel Blob storage. When someone opens a ReplayDB share link, the app retrieves the saved workspace from Blob. Local development still uses a writable folder.

**Result.** Tx 112 published successfully on Vercel Preview, and its link opened again after a new Preview deployment.

## Bug 2 — The first query could time out during startup

**Problem encountered.** Opening a shared workspace in a fresh browser tab and running the starter query sometimes returned a timeout on the first attempt. Retrying returned the expected result.

**Cause.** The worker had 20 seconds to load and initialize the WebAssembly database. The observed first load needed about 25 seconds.

**Resolution.** The worker startup limit was raised to 60 seconds. Queries still run under the existing, shorter execution limit after the worker starts.

**Result.** A first run on a fresh deployment returned one row in about 25 seconds. All 48 tests passed, including checks for slow startup, a stalled worker, and query time limits.
