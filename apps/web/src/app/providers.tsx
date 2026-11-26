'use client';

import { createAppClient, ViauCloudyProvider } from '@viaucloudy/app-core';
import { createWebTokenStorage } from '@viaucloudy/app-core/web';
import { useState, type ReactNode } from 'react';
import { SessionEvents } from '@/components/guards/session-events';
import { ToastProvider, TooltipProvider } from '@/components/ui';
import { webIdentity } from '@/lib/device-identity';
import { createQueryClient } from '@/lib/query-client';

function createRuntime() {
  const { api, session } = createAppClient({
    baseUrl: '', // same origin: /api/v1 goes to the media server (Caddy in production, Next rewrites in dev)
    identity: webIdentity(),
    cookieRefresh: true, // refresh token in the httpOnly vc_refresh cookie, access token in memory only
    storage: createWebTokenStorage(), // sign-in / sign-out follow across tabs
  });
  return { api, session, queryClient: createQueryClient() };
}

/** App-wide client providers: api-client + session (bootstrapped on mount) + TanStack Query, tooltips, toasts. */
export function Providers({ children }: { children: ReactNode }) {
  const [{ api, session, queryClient }] = useState(createRuntime);
  return (
    <ViauCloudyProvider api={api} session={session} queryClient={queryClient}>
      <TooltipProvider>
        <ToastProvider>
          <SessionEvents />
          {children}
        </ToastProvider>
      </TooltipProvider>
    </ViauCloudyProvider>
  );
}
