import type { Metadata } from 'next';
import { WorkspaceAuthor } from '@/components/workspaces/workspace-author';
import { assistantConfigured } from '@/lib/workspaces/assistant-provider';

export const metadata: Metadata = { title: 'Shareable Workspaces | ReplayDB' };
export const dynamic = 'force-dynamic';

export default function WorkspacePage() {
  return <WorkspaceAuthor assistantConfigured={assistantConfigured()} />;
}
