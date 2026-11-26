import { render, type RenderOptions } from '@testing-library/react';
import { createAppClient, ViauCloudyProvider } from '@viaucloudy/app-core';
import type { Me } from '@viaucloudy/contracts';
import type { ReactElement, ReactNode } from 'react';
import { ToastProvider, TooltipProvider } from '@/components/ui';
import { createQueryClient } from '@/lib/query-client';
import { FakeApi, Reply } from './fake-api';
import { makeTokens } from './fixtures';

export interface RenderAppOptions extends Omit<RenderOptions, 'wrapper'> {
  /** Signed in as this `me` (bootstrap answers refresh + /auth/me); `null` = signed out. */
  me?: Me | null;
  api?: FakeApi;
}

/** Renders inside the real provider stack (api-client + session + query client + tooltips + toasts) on a fake API. */
export function renderApp(
  ui: ReactElement,
  { me = null, api = new FakeApi(), ...options }: RenderAppOptions = {},
) {
  let current = me;
  // Session routes answer as `me` unless the test registered its own.
  const fallback = (method: string, path: string, handler: Parameters<FakeApi['on']>[2]) => {
    if (!api.has(method, path)) api.on(method, path, handler);
  };
  fallback('POST', '/auth/refresh', () => {
    if (!current) throw Reply.error(401, 'unauthorized');
    return makeTokens(current);
  });
  fallback('GET', '/auth/me', () => {
    if (!current) throw Reply.error(401, 'unauthorized');
    return current;
  });
  fallback('POST', '/auth/logout', () => {
    current = null;
    return { ok: true };
  });
  const { api: client, session } = createAppClient({
    baseUrl: '',
    identity: { platform: 'web', deviceName: 'Test browser' },
    cookieRefresh: true,
    fetch: api.fetch,
  });
  const queryClient = createQueryClient();
  queryClient.setDefaultOptions({
    queries: { retry: false, staleTime: Infinity },
    mutations: { retry: false },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <ViauCloudyProvider api={client} session={session} queryClient={queryClient}>
      <TooltipProvider delayDuration={0}>
        <ToastProvider>{children}</ToastProvider>
      </TooltipProvider>
    </ViauCloudyProvider>
  );
  const result = render(ui, { wrapper, ...options });
  return {
    ...result,
    api,
    session,
    queryClient,
    /** Change what /auth/me answers next (e.g. after selecting a profile). */
    setMe: (next: Me | null) => {
      current = next;
    },
  };
}

/** Renders inside tooltip + toast providers only (pure UI kit tests). */
export function renderUi(ui: ReactElement, options?: Omit<RenderOptions, 'wrapper'>) {
  return render(ui, {
    wrapper: ({ children }) => (
      <TooltipProvider delayDuration={0}>
        <ToastProvider>{children}</ToastProvider>
      </TooltipProvider>
    ),
    ...options,
  });
}
