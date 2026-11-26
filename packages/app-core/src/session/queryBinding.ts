import type { QueryClient } from '@tanstack/react-query';
import { isApiError } from '../lib/errors';
import { queryKeys } from '../query/keys';
import type { SessionState } from './state';
import type { SessionStore } from './store';

const userIdOf = (state: SessionState): string | null =>
  state.status === 'signedIn' ? state.me.user.id : null;
const profileIdOf = (state: SessionState): string | null =>
  state.status === 'signedIn' ? (state.me.profile?.id ?? null) : null;

/**
 * Keeps the query cache consistent with the session:
 *  - signing out, expiry or a different account → `queryClient.clear()` (nothing of the old account survives);
 *  - another profile selected → every profile-scoped (catalog) cache is removed;
 *  - a query or mutation failing with 401 → `session.handleSessionExpired()` (covers clients not built by
 *    `createAppClient`).
 * Returns the unsubscribe function. `ViauCloudyProvider` calls this for you.
 */
export function bindQueryClient(session: SessionStore, queryClient: QueryClient): () => void {
  let previous = session.getSnapshot();
  const unsubscribeSession = session.subscribe(() => {
    const next = session.getSnapshot();
    const prevUser = userIdOf(previous);
    const prevProfile = profileIdOf(previous);
    previous = next;
    if (prevUser && prevUser !== userIdOf(next)) {
      queryClient.clear();
    } else if (prevUser && prevProfile !== profileIdOf(next)) {
      queryClient.removeQueries({ queryKey: queryKeys.profile.all });
    }
  });
  const onUpdate = (event: { type: string; action?: { type: string; error?: unknown } }) => {
    if (
      event.type === 'updated' &&
      event.action?.type === 'error' &&
      isApiError(event.action.error, 'unauthorized')
    )
      void session.handleSessionExpired();
  };
  const unsubscribeQueries = queryClient.getQueryCache().subscribe(onUpdate);
  const unsubscribeMutations = queryClient.getMutationCache().subscribe(onUpdate);
  return () => {
    unsubscribeSession();
    unsubscribeQueries();
    unsubscribeMutations();
  };
}
