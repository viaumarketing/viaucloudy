import { setFocus } from '@noriginmedia/norigin-spatial-navigation';
import { flattenPages, useMyList } from '@viaucloudy/app-core';
import type { TitleCard } from '@viaucloudy/contracts';
import { ListVideo, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useRouter, useScreenFocus } from '../../app/navigation';
import { ScrollArea } from '../../focus/ScrollArea';
import { paths } from '../../lib/router';
import { Button } from '../../ui/Button';
import { ScreenState, Skeleton } from '../../ui/Feedback';
import { NAV_KEY } from '../shell/BrowseShell';
import { CardGrid, gridCardKey } from './CardGrid';
import { useMyListToggle } from './useMyListToggle';
import './browse.css';

const COLUMNS = 5;
const CARD_WIDTH = 312;

/**
 * Where focus goes once a card removed from My List has left the grid: the card that took its place (or the new last
 * one), the rail when the list is empty; null while the removed card is still listed. Pure (unit tested).
 */
export function focusAfterRemoval(items: readonly { id: string }[], removed: { id: string; index: number }): string | null {
  if (items.some((item) => item.id === removed.id)) return null;
  const next = items[Math.min(removed.index, items.length - 1)];
  return next ? gridCardKey('mylist', next.id) : NAV_KEY('myList');
}

/** My List: what the profile saved, newest first. Hold OK on a card to remove it. */
export function MyListScreen() {
  const router = useRouter();
  const list = useMyList({ limit: 40 });
  const toggle = useMyListToggle();
  const items = useMemo(() => flattenPages(list.data), [list.data]);
  // Hold OK removes the card: focus moves to the card that takes its place, not back to the first one.
  const removed = useRef<{ id: string; index: number } | null>(null);
  const remove = useCallback(
    (item: TitleCard) => {
      if (item.userState?.inMyList !== false) removed.current = { id: item.id, index: items.findIndex((i) => i.id === item.id) };
      toggle(item);
    },
    [items, toggle],
  );
  useEffect(() => {
    if (!removed.current) return;
    const target = focusAfterRemoval(items, removed.current);
    if (!target) return;
    removed.current = null;
    void setFocus(target);
  }, [items]);
  const failed = list.isError && !list.data;
  useScreenFocus(
    failed ? 'mylist-retry' : items[0] ? gridCardKey('mylist', items[0].id) : 'nav:myList',
    list.isSuccess || failed,
    failed ? 'error' : 'content',
  );

  return (
    <div className="page" data-testid="my-list">
      <header className="page-header">
        <h1 className="t-h1">My List</h1>
        {items.length ? (
          <p className="t-body t-muted">{`${items.length}${list.hasNextPage ? '+' : ''} ${items.length === 1 ? 'title' : 'titles'} · Hold OK on a card to remove it`}</p>
        ) : null}
      </header>
      {failed ? (
        <ScreenState
          title="My List didn’t load"
          message="Check the connection to your server and try again."
          actions={<Button focusKey="mylist-retry" label="Try again" icon={RefreshCw} variant="primary" size="lg" onPress={() => void list.refetch()} />}
        />
      ) : list.isPending ? (
        <div className="grid" style={{ gridTemplateColumns: `repeat(${COLUMNS}, ${CARD_WIDTH}px)` }} aria-busy="true">
          {Array.from({ length: 10 }, (_, i) => (
            <div key={i}>
              <Skeleton width={CARD_WIDTH} height={176} />
              <Skeleton width={200} height={26} style={{ marginTop: 14 }} />
            </div>
          ))}
        </div>
      ) : items.length === 0 ? (
        <ScreenState
          icon={ListVideo}
          title="Your list is empty"
          message="Choose My List on a title page — or hold OK on any card — to save shows and movies for later."
          testId="mylist-empty"
        />
      ) : (
        <ScrollArea className="grid-scroll" marginTop={60} marginBottom={80}>
          <CardGrid
            items={items}
            columns={COLUMNS}
            cardWidth={CARD_WIDTH}
            focusKeyPrefix="mylist"
            onPress={(item) => router.push(paths.title(item.id))}
            onLongPress={remove}
            onEndReached={() => {
              if (list.hasNextPage && !list.isFetchingNextPage) void list.fetchNextPage();
            }}
            testId="mylist-grid"
          />
        </ScrollArea>
      )}
    </div>
  );
}
