'use client';

import { flattenPages, useMyList, useSession, useSetInMyList } from '@viaucloudy/app-core';
import type { TitleCard } from '@viaucloudy/contracts';
import { ListPlus, X } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef } from 'react';
import { Button, EmptyState, ErrorState, Tooltip, useToast } from '@/components/ui';
import { cn } from '@/lib/cn';
import { describeError } from '@/lib/errors';
import { routes } from '@/lib/routes';
import { GUTTER } from './catalog-row';
import { GridPager, TitleGrid, TitleGridSkeleton } from './title-grid';

/** /my-list — the profile's list, newest first; titles can be removed (with undo) right from the grid. */
export function MyListView() {
  const list = useMyList({ limit: 42 });
  const { isKidsProfile } = useSession();
  const setInMyList = useSetInMyList();
  const { toast, error } = useToast();
  const items = flattenPages(list.data);
  const gridRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  // Removing a title takes its button away with it: keyboard focus moves on to the "remove" button of the title
  // that took its place (the previous one at the end, the heading once the list is empty), not to the page.
  const refocusAt = useRef<number | null>(null);
  useEffect(() => {
    const index = refocusAt.current;
    if (index === null) return;
    refocusAt.current = null;
    const buttons = gridRef.current?.querySelectorAll<HTMLButtonElement>('button[data-remove-title]') ?? [];
    const target = buttons[Math.min(index, buttons.length - 1)];
    if (target) target.focus({ preventScroll: false });
    else headingRef.current?.focus();
  }, [items.length]);

  const remove = (title: TitleCard) => {
    const index = items.findIndex((item) => item.id === title.id);
    if (gridRef.current?.contains(document.activeElement)) refocusAt.current = Math.max(0, index);
    setInMyList.mutate(
      { titleId: title.id, inMyList: false },
      {
        onSuccess: () =>
          toast({
            id: `my-list-removed-${title.id}`,
            title: `Removed ${title.title} from My List`,
            action: {
              label: 'Undo',
              altText: `Add ${title.title} back to My List`,
              onClick: () =>
                setInMyList.mutate(
                  { titleId: title.id, inMyList: true },
                  {
                    onError: (err) => error(`Could not add ${title.title} back`, describeError(err).message),
                  },
                ),
            },
          }),
        onError: (err) => error(`Could not remove ${title.title}`, describeError(err).message),
      },
    );
  };

  return (
    <div className={cn('pt-24 lg:pt-28', GUTTER)}>
      <header className="flex flex-wrap items-end justify-between gap-3">
        <h1
          ref={headingRef}
          tabIndex={-1}
          className="font-display text-3xl font-extrabold tracking-tight text-fg outline-none sm:text-4xl"
        >
          My List
        </h1>
        {items.length > 0 && (
          <p className="text-sm text-muted">
            {items.length}
            {list.hasNextPage ? '+' : ''} title{items.length === 1 ? '' : 's'}
          </p>
        )}
      </header>
      <div className="mt-8">
        {list.isPending ? (
          <TitleGridSkeleton />
        ) : list.isError && items.length === 0 ? (
          <ErrorState
            error={list.error}
            title="We couldn’t load your list"
            onRetry={() => void list.refetch()}
            retrying={list.isRefetching}
          />
        ) : items.length === 0 ? (
          <EmptyState
            size="lg"
            icon={<ListPlus aria-hidden="true" />}
            title="Your list is empty"
            description="Add movies and shows with the + button and they’ll wait for you here."
            action={
              <Button asChild>
                <Link href={isKidsProfile ? routes.kids : routes.browse}>Find something to watch</Link>
              </Button>
            }
          />
        ) : (
          <div ref={gridRef}>
            <TitleGrid
              id="my-list"
              items={items}
              label="My List"
              renderAction={(title) => (
                <Tooltip content="Remove from My List">
                  <button
                    type="button"
                    aria-label={`Remove ${title.title} from My List`}
                    data-remove-title
                    onClick={() => remove(title)}
                    className="focus-ring inline-flex size-8 items-center justify-center rounded-full border border-white/40 bg-black/70 text-white backdrop-blur transition-colors hover:border-white hover:bg-black/85"
                  >
                    <X className="size-4" aria-hidden="true" />
                  </button>
                </Tooltip>
              )}
            />
            <GridPager
              hasMore={list.hasNextPage}
              loading={list.isFetchingNextPage}
              error={list.isFetchNextPageError ? list.error : null}
              onLoadMore={() => void list.fetchNextPage()}
              className="pt-10"
            />
          </div>
        )}
      </div>
    </div>
  );
}
