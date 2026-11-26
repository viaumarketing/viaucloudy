'use client';

import { useSystemInfo } from '@viaucloudy/app-core';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { routes } from '@/lib/routes';

/** Sends visitors of a brand-new server (no accounts yet) to the first-run setup wizard. */
export function SetupRedirect() {
  const system = useSystemInfo();
  const router = useRouter();
  const setupRequired = system.data?.setupRequired === true;
  useEffect(() => {
    if (setupRequired) router.replace(routes.setup);
  }, [setupRequired, router]);
  return null;
}
