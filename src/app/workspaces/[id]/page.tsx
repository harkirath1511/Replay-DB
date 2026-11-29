import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { WorkspaceViewer } from '@/components/workspaces/workspace-viewer';
import { demoFix } from '@/lib/workspaces/model';
import { WorkspaceStore } from '@/lib/workspaces/store';
import { loadDemoWorkspace } from '@/lib/workspaces/verify';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'SQL Reproduction | ReplayDB', robots: { index: false, follow: false } };

export default async function SharedWorkspace({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const workspace = id === 'demo' ? await loadDemoWorkspace() : await new WorkspaceStore().get(id);
  if (!workspace) notFound();
  return <WorkspaceViewer key={id} workspace={workspace} demoFix={id === 'demo' ? demoFix : undefined} />;
}
