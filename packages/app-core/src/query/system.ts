import { useQuery } from '@tanstack/react-query';
import type { HealthStatus, LegalInfo, SystemInfo } from '@viaucloudy/contracts';
import { useApi } from '../client/context';
import { queryKeys } from './keys';
import type { QueryOptions } from './options';

/** GET /system/info — server name, setup state, billing/metadata availability, activation URL. Public. */
export function useSystemInfo(options?: QueryOptions<SystemInfo>) {
  const api = useApi();
  return useQuery({
    staleTime: 5 * 60_000,
    ...options,
    queryKey: queryKeys.public.systemInfo(),
    queryFn: () => api.system.info(),
    enabled: options?.enabled ?? true,
  });
}

/**
 * GET /system/legal — the operator's Terms of Use and Privacy Policy for the legal pages and the sign-up / checkout
 * consent links. Render `markdown` when set, otherwise link to `url`. Public.
 */
export function useLegalInfo(options?: QueryOptions<LegalInfo>) {
  const api = useApi();
  return useQuery({
    staleTime: 5 * 60_000,
    ...options,
    queryKey: queryKeys.public.legal(),
    queryFn: () => api.system.legal(),
    enabled: options?.enabled ?? true,
  });
}

/** GET /health — rejects (503) while the server's database is down. Public. */
export function useHealth(options?: QueryOptions<HealthStatus>) {
  const api = useApi();
  return useQuery({
    retry: false,
    ...options,
    queryKey: queryKeys.public.health(),
    queryFn: () => api.system.health(),
    enabled: options?.enabled ?? true,
  });
}
