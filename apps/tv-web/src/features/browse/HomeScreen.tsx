import { useDebouncedValue, useHome, useTitle } from '@viaucloudy/app-core';
import type { Billboard as BillboardData, CatalogType, Row as RowData, RowItem, TitleCard } from '@viaucloudy/contracts';
import { CalendarClock, Info, Play, Plus, Check, RefreshCw, Clapperboard } from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import { useRouter, useScreenFocus, useScreenMemory } from '../../app/navigation';
import { FocusGroup } from '../../focus/Focusable';
import { paths } from '../../lib/router';
import { Button } from '../../ui/Button';
import { ScreenState, Skeleton } from '../../ui/Feedback';
import { titleComingLabel } from '../title/comingSoon';
import { HeroBackdrop, HeroDetails } from './Hero';
import { NAV_KEY } from '../shell/BrowseShell';
import { cardKey, Row, ROW_H } from './Row';
import { useMyListToggle } from './useMyListToggle';
import './browse.css';

/** Rows this far from the focused one render their cards. */
const NEAR = 2;
/** Where the focused row sits while browsing rows (under the hero details). */
const ROWS_FOCUS_TOP = 560;
/** Where the first row peeks in below the billboard. */
const ROWS_BILLBOARD_TOP = 850;

type Mode = 'billboard' | 'rows';

/**
 * Home, Shows and Movies (`GET /catalog/home?type=`): the billboard (Play / Resume, More info, My List) above the
 * rows. While browsing the rows the hero follows focus — the focused title's art, details and synopsis — and the
 * focused row moves up under it; the focused card sits at the row's left edge.
 */
export function HomeScreen({ type }: { type: CatalogType }) {
  const home = useHome(type);
  const memory = useScreenMemory();
  const router = useRouter();
  const toggleMyList = useMyListToggle();

  const rows = useMemo(() => (home.data?.rows ?? []).filter((r) => r.items.length > 0), [home.data]);
  const billboard = home.data?.billboard ?? null;

  const [mode, setMode] = useState<Mode>(() => (memory.get('mode') as Mode | undefined) ?? 'billboard');
  const [rowIndex, setRowIndex] = useState(() => Number(memory.get('row') ?? 0));
  const [focusedItem, setFocusedItem] = useState<TitleCard | null>(null);
  const effectiveMode: Mode = billboard ? mode : 'rows';

  const failed = home.isError && !home.data;
  const ready = home.isSuccess || failed;
  const firstRow = rows[0];
  // An error offers Try again; an empty catalog has nothing to focus but the rail.
  const defaultFocus = failed
    ? 'home-retry'
    : billboard
      ? billboardComingLabel(billboard)
        ? 'billboard-info'
        : 'billboard-play'
      : firstRow
        ? cardKey(firstRow.id, firstRow.items[0]!.id)
        : NAV_KEY(type === 'all' ? 'home' : type);
  useScreenFocus(defaultFocus, ready, failed ? 'error' : 'content');

  const onFocusItem = useCallback(
    (index: number, item: RowItem, itemIndex: number) => {
      setMode('rows');
      setRowIndex(index);
      setFocusedItem(item);
      memory.set('mode', 'rows');
      memory.set('row', String(index));
      memory.set(`ri:${index}`, String(itemIndex));
    },
    [memory],
  );

  const onBillboardFocus = useCallback(() => {
    setMode('billboard');
    memory.set('mode', 'billboard');
  }, [memory]);

  const open = useCallback(
    (item: RowItem, row: RowData) => {
      if (row.kind === 'continue_watching' && item.continue) {
        router.push(paths.watch(item.id, { episodeId: item.continue.episodeId, from: router.getCurrent().path }));
        return;
      }
      router.push(paths.title(item.id));
    },
    [router],
  );
  const longPress = useCallback(
    (item: RowItem, row: RowData) => {
      // Hold OK: Continue Watching opens the title page, every other card toggles My List.
      if (row.kind === 'continue_watching') router.push(paths.title(item.id));
      else toggleMyList(item);
    },
    [router, toggleMyList],
  );

  if (failed) {
    return (
      <ScreenState
        icon={RefreshCw}
        title="This page didn’t load"
        message="Check the connection to your server and try again."
        actions={<Button focusKey="home-retry" label="Try again" icon={RefreshCw} variant="primary" size="lg" onPress={() => void home.refetch()} />}
        testId="home-error"
      />
    );
  }
  if (!home.data) return <HomeSkeleton />;
  if (rows.length === 0 && !billboard) {
    return (
      <ScreenState
        icon={Clapperboard}
        title={type === 'movies' ? 'No movies yet' : type === 'shows' ? 'No shows yet' : 'Nothing to watch yet'}
        message="Titles appear here once the server’s libraries have been scanned."
        testId="home-empty"
      />
    );
  }

  const heroTitle = effectiveMode === 'billboard' ? billboard : focusedItem;
  const rowsTop = effectiveMode === 'billboard' ? ROWS_BILLBOARD_TOP : ROWS_FOCUS_TOP - rowIndex * ROW_H;

  return (
    <div className="home" data-testid="home" data-mode={effectiveMode}>
      <HeroBackdrop imageKey={heroTitle ? (heroTitle.images.backdrop ?? heroTitle.images.thumb) : null} />
      {billboard ? (
        <Billboard billboard={billboard} visible={effectiveMode === 'billboard'} onFocused={onBillboardFocus} onToggleMyList={toggleMyList} />
      ) : null}
      {effectiveMode === 'rows' ? <FocusedDetails item={focusedItem} /> : null}
      <FocusGroup focusKey="home-rows" className="rows" style={{ transform: `translateY(${rowsTop}px)` }}>
        {rows.map((row, i) => (
          <Row
            key={row.id}
            row={row}
            index={i}
            near={Math.abs(i - (effectiveMode === 'billboard' ? 0 : rowIndex)) <= NEAR}
            initialIndex={Number(memory.get(`ri:${i}`) ?? 0)}
            dimmed={effectiveMode === 'rows' && i < rowIndex}
            onFocusItem={onFocusItem}
            onPress={open}
            onLongPress={longPress}
          />
        ))}
      </FocusGroup>
    </div>
  );
}

function Billboard({
  billboard,
  visible,
  onFocused,
  onToggleMyList,
}: {
  billboard: BillboardData;
  visible: boolean;
  onFocused: () => void;
  onToggleMyList: (title: BillboardData) => void;
}) {
  const router = useRouter();
  const inMyList = billboard.userState?.inMyList ?? false;
  const coming = billboardComingLabel(billboard);
  const target = coming ? null : billboard.playTarget;
  return (
    <div className={`billboard ${visible ? 'is-visible' : ''}`} data-testid="billboard">
      <HeroDetails title={billboard} overview={billboard.overview} tagline={billboard.tagline} big />
      <FocusGroup focusKey="billboard-actions" className="row billboard-actions">
        {target ? (
          <Button
            focusKey="billboard-play"
            label={target.label || 'Play'}
            icon={Play}
            variant="primary"
            size="lg"
            onFocused={onFocused}
            onPress={() =>
              router.push(
                paths.watch(target.titleId, { episodeId: target.episodeId, t: target.positionMs / 1000, from: router.getCurrent().path }),
              )
            }
            testId="billboard-play"
          />
        ) : coming ? (
          <div className="billboard-coming" role="status" data-testid="billboard-coming-soon">
            <CalendarClock aria-hidden="true" strokeWidth={2.25} />
            <span>{coming}</span>
          </div>
        ) : null}
        <Button
          focusKey="billboard-info"
          label="More info"
          icon={Info}
          size="lg"
          onFocused={onFocused}
          onPress={() => router.push(paths.title(billboard.id))}
          testId="billboard-info"
        />
        <Button
          focusKey="billboard-mylist"
          label={inMyList ? 'In My List' : 'My List'}
          icon={inMyList ? Check : Plus}
          size="lg"
          pressed={inMyList}
          onFocused={onFocused}
          onPress={() => onToggleMyList(billboard)}
          testId="billboard-mylist"
        />
      </FocusGroup>
    </div>
  );
}

/**
 * "Coming December 12" in place of the billboard's Play when the title is scheduled. The server only picks playable
 * titles (`playTarget` is required), but a scheduled one must never offer a Play that answers `coming_soon`.
 */
function billboardComingLabel(billboard: BillboardData): string | null {
  return titleComingLabel({ comingSoon: billboard.comingSoon, playTarget: billboard.playTarget ?? null });
}

/** Details of the focused card. The synopsis comes from the title (fetched once focus rests on a card). */
function FocusedDetails({ item }: { item: TitleCard | null }) {
  const settledId = useDebouncedValue(item?.id ?? null, 350);
  const detail = useTitle(settledId, { staleTime: 5 * 60_000 });
  if (!item) return null;
  const overview = detail.data && detail.data.id === item.id ? detail.data.overview : null;
  return (
    <div className="focused-details" data-testid="focused-details">
      <HeroDetails title={item} overview={overview} pendingOverview={settledId !== item.id || detail.isPending} />
    </div>
  );
}

function HomeSkeleton() {
  return (
    <div className="home home-skeleton" aria-busy="true" data-testid="home-loading">
      <div className="hero-skeleton">
        <Skeleton width={720} height={96} />
        <Skeleton width={520} height={36} style={{ marginTop: 28 }} />
        <Skeleton width={860} height={36} style={{ marginTop: 28 }} />
        <Skeleton width={760} height={36} style={{ marginTop: 14 }} />
        <div className="row" style={{ marginTop: 44 }}>
          <Skeleton width={220} height={84} />
          <Skeleton width={260} height={84} />
          <Skeleton width={200} height={84} />
        </div>
      </div>
      <div className="rows-skeleton">
        <Skeleton width={320} height={36} />
        <div className="row" style={{ marginTop: 24 }}>
          {[0, 1, 2, 3, 4].map((i) => (
            <Skeleton key={i} width={336} height={189} />
          ))}
        </div>
      </div>
    </div>
  );
}

