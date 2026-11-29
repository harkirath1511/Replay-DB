import type { Metadata } from 'next';
import { WorkspaceAuthor } from '@/components/workspaces/workspace-author';

export const metadata: Metadata = { title: 'Shareable Workspaces | ReplayDB' };

export default function WorkspacePage() {
  return <WorkspaceAuthor />;
}
