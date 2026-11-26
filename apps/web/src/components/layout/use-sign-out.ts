'use client';

import { useSessionStore } from '@viaucloudy/app-core';
import { useRouter } from 'next/navigation';
import { useCallback } from 'react';
import { useToast } from '@/components/ui';
import { routes } from '@/lib/routes';

/** Signs out (UI immediately, server session revoked in the background) and returns to the home page. */
export function useSignOutAction() {
  const session = useSessionStore();
  const router = useRouter();
  const { info } = useToast();
  return useCallback(() => {
    router.replace(routes.home);
    void session.signOut().finally(() => info('You are signed out', 'See you next time.'));
  }, [session, router, info]);
}
