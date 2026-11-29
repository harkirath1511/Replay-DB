import Link from 'next/link';

export default function WorkspaceNotFound() {
  return (
    <main className="shell page-container workspace-page">
      <div className="page-header-block"><h1>Workspace link unavailable</h1></div>
      <p className="page-subtitle">Check the address or ask the author for a current link. Revoked links can no longer be opened.</p>
      <Link href="/workspaces" className="button outline workspace-back">Back to Shareable Workspaces</Link>
    </main>
  );
}
