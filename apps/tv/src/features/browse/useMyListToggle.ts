import { useSetInMyList } from '@viaucloudy/app-core';
import type { RowItem } from '@viaucloudy/contracts';
import { useCallback } from 'react';
import { useToast } from '../../ui/Toast';

/**
 * Hold Select on a card: add the title to My List, or take it off (optimistic, every cached card updates at
 * once; a failure rolls back and says so).
 */
export function useMyListToggle(): (item: Pick<RowItem, 'id' | 'title' | 'userState'>) => void {
  const setInMyList = useSetInMyList();
  const toast = useToast();
  return useCallback(
    (item) => {
      const inMyList = !item.userState?.inMyList;
      setInMyList.mutate(
        { titleId: item.id, inMyList },
        { onError: () => toast.show('Couldn’t update My List. Try again.') },
      );
      toast.show(inMyList ? `Added “${item.title}” to My List` : `Removed “${item.title}” from My List`);
    },
    // `mutate` is stable; the mutation object itself changes on every state change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [setInMyList.mutate, toast],
  );
}
