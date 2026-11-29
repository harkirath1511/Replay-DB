import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import './workspace.css';

export const metadata: Metadata = { referrer: 'no-referrer' };

export default function WorkspaceLayout({ children }: { children: ReactNode }) {
  return children;
}
