import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { NextEpisodeResponse, OfflineProgressItem } from '@viaucloudy/contracts';
import { useApi } from '../client/context';
import { rowIdStartsWith } from './catalogCache';
import { queryKeys } from './keys';
import { isEnabled, useProfileScope, type QueryOptions } from './options';

/** GET /playback/next/{titleId}?episodeId= — without `episodeId`: the profile's "next up" episode. */
export function useNextEpisode(
  titleId: string | null | undefined,
  episodeId?: string | null,
  options?: QueryOptions<NextEpisodeResponse>,
) {
  const api = useApi();
  const scope = useProfileScope();
  const id = titleId ?? '';
  return useQuery({
    ...options,
    queryKey: queryKeys.profile.next(scope.profileId, id, episodeId),
    queryFn: () => api.playback.next(id, episodeId ?? undefined),
    enabled: isEnabled(scope, options, id.length > 0),
  });
}

/**
 * What watching changes for a profile: Continue Watching (home + its row), the title's play target / progress
 * (details, seasons, next episode) and the viewing history.
 */
export function invalidateAfterWatching(
  queryClient: QueryClient,
  profileId: string,
  titleIds: Iterable<string>,
): Promise<unknown> {
  const tasks: Array<Promise<unknown>> = [
    queryClient.invalidateQueries({ queryKey: queryKeys.profile.homeAll(profileId) }),
    queryClient.invalidateQueries({
      queryKey: queryKeys.profile.rows(profileId),
      predicate: rowIdStartsWith('continue'),
    }),
    queryClient.invalidateQueries({ queryKey: queryKeys.profile.historyAll(profileId) }),
  ];
  for (const titleId of new Set(titleIds)) {
    tasks.push(queryClient.invalidateQueries({ queryKey: queryKeys.profile.title(profileId, titleId) }));
  }
  return Promise.all(tasks);
}

/** PUT /playback/progress — upload positions recorded while offline (downloads). */
export function useSyncOfflineProgress() {
  const api = useApi();
  const queryClient = useQueryClient();
  const { profileId } = useProfileScope();
  return useMutation({
    mutationFn: (items: OfflineProgressItem[]) => api.playback.syncOfflineProgress(items),
    onSuccess: (_data, items) =>
      invalidateAfterWatching(
        queryClient,
        profileId,
        items.map((i) => i.titleId),
      ),
  });
}
