'use client';

import { useQueryClient } from '@tanstack/react-query';
import { isRestrictedProfileError, useSessionStore } from '@viaucloudy/app-core';
import { useEffect, useState } from 'react';

type CacheEvent = { type: string; action?: { type: string; error?: unknown } };

/**
 * The admin API refuses restricted profile sessions itself (403 `forbidden`, `details.reason:
 * 'restricted_profile'`). <Guard require="staff"> already keeps kids and teen profiles out, but the server can know
 * better than the page: a PIN was set on the selected profile from another device, the profile was deleted there,
 * or it was made a kids or teen profile.
 *
 * The api client re-reads the session before such a refusal reaches the page (`SessionStore.recoverRefusedProfile`,
 * wired by `createAppClient`): a refreshed token carries the session's current selection. Without a profile (the
 * PIN and delete cases) the request is sent again and the dashboard simply continues; a profile that is now kids or
 * teen gets the usual notice from the guard's own rules.
 *
 * Returns true when a refusal still reached a query or mutation while the selected profile was selected: the guard
 * then shows the "switch profile" notice instead of an error on every card. Selecting another profile lets the
 * dashboard in again.
 */
export function useRestrictedProfileRefusal(enabled: boolean, profileId: string | null): boolean {
  const queryClient = useQueryClient();
  const session = useSessionStore();
  // The profile (null: none) that was selected when the server refused; undefined: nothing refused.
  const [refusedFor, setRefusedFor] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    if (!enabled) return;
    const onUpdate = (event: CacheEvent) => {
      if (event.type !== 'updated' || event.action?.type !== 'error' || !isRestrictedProfileError(event.action.error)) return;
      // The store, not the last render: the re-read before the refusal may have changed the profile just now.
      const state = session.getSnapshot();
      setRefusedFor(state.status === 'signedIn' ? (state.me.profile?.id ?? null) : null);
    };
    const unsubscribeQueries = queryClient.getQueryCache().subscribe(onUpdate);
    const unsubscribeMutations = queryClient.getMutationCache().subscribe(onUpdate);
    return () => {
      unsubscribeQueries();
      unsubscribeMutations();
    };
  }, [enabled, queryClient, session]);

  return enabled && refusedFor !== undefined && refusedFor === profileId;
}
