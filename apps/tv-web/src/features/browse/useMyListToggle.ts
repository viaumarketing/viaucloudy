import { useSetInMyList } from '@viaucloudy/app-core';
import { useCallback } from 'react';
import { useToast } from '../../ui/Toast';

/** Adds / removes a title from My List (optimistic in every cached list) and says so. */
export function useMyListToggle() {
  const setInMyList = useSetInMyList();
  const toast = useToast();
  return useCallback(
    (title: { id: string; title: string; userState?: { inMyList: boolean } | null }) => {
      const add = !(title.userState?.inMyList ?? false);
      setInMyList.mutate(
        { titleId: title.id, inMyList: add },
        {
          onSuccess: () => toast(add ? `Added “${title.title}” to My List` : `Removed “${title.title}” from My List`),
          onError: () => toast('My List couldn’t be updated. Try again.'),
        },
      );
    },
    [setInMyList, toast],
  );
}
