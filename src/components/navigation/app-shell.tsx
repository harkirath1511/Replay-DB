'use client';

import { ArrowLeft, History } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { ReplayProvider } from '@/context/replay-context';
import { SiteFooter } from './site-footer';
import { SiteHeader } from './site-header';

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  // Workspace visitors never load the ledger, monitored tables, or live status.
  if (pathname === '/workspaces' || pathname.startsWith('/workspaces/')) {
    return (
      <div className="min-h-screen">
        <header className="site-header shell workspace-header">
          <Link href="/" className="wordmark" aria-label="ReplayDB home" prefetch={false}>
            <span className="brand-mark"><History size={20} /></span>
            replay<span>db</span><sup>®</sup>
          </Link>
          <Link href={pathname === '/workspaces' ? '/' : '/workspaces'} className="text-link" prefetch={false}>
            <ArrowLeft size={14} aria-hidden="true" />
            {pathname === '/workspaces' ? 'ReplayDB overview' : 'Shareable Workspaces'}
          </Link>
        </header>
        {children}
      </div>
    );
  }

  return (
    <ReplayProvider>
      <div className="min-h-screen flex flex-col justify-between">
        <SiteHeader />
        <div className="flex-1">{children}</div>
        <SiteFooter />
      </div>
    </ReplayProvider>
  );
}
