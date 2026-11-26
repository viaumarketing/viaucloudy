import { QueryClient } from '@tanstack/react-query';
import { ApiError } from '@viaucloudy/api-client';

const MAX_RETRIES = 2;

/**
 * Query retry rule: client errors (4xx — validation, auth, not found, rate limits) are final; network failures
 * and 5xx are retried twice with backoff.
 */
export function shouldRetryQuery(failureCount: number, error: unknown): boolean {
  if (error instanceof ApiError && error.status >= 400 && error.status < 500) return false;
  return failureCount < MAX_RETRIES;
}

export const retryDelay = (attempt: number) => Math.min(1000 * 2 ** attempt, 8000);

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 60_000,
        gcTime: 10 * 60_000,
        retry: shouldRetryQuery,
        retryDelay,
        refetchOnWindowFocus: false,
      },
      mutations: { retry: false },
    },
  });
}
