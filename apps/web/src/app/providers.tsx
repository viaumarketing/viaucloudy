'use client';

import { bindProfileRequired, createAppClient, ViauCloudyProvider, withRetryAfterDetails } from '@viaucloudy/app-core';
import { createWebTokenStorage } from '@viaucloudy/app-core/web';
import { useEffect, useState, type ReactNode } from 'react';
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
    // 429s carry their Retry-After into the error, so forms can say how long to wait.
    fetch: withRetryAfterDetails((...args) => globalThis.fetch(...args)),
  });
  return { api, session, queryClient: createQueryClient() };
}

/** App-wide client providers: api-client + session (bootstrapped on mount) + TanStack Query, tooltips, toasts. */
export function Providers({ children }: { children: ReactNode }) {
  const [{ api, session, queryClient }] = useState(createRuntime);
  // A profile route answering 403 `profile_required` (a PIN was set on the profile from another device) sends the
  // session back to "Who's watching?" (the guards redirect there) instead of failing every row.
  useEffect(() => bindProfileRequired(session, queryClient), [session, queryClient]);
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
