// @vitest-environment jsdom
import { getCurrentFocusKey, setFocus } from '@noriginmedia/norigin-spatial-navigation';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import type { PlaybackError } from '@viaucloudy/app-core';
import { ApiError } from '@viaucloudy/api-client';
import type { Episode, PlayTarget, SeasonSummary, TitleDetail } from '@viaucloudy/contracts';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { RouterProvider, ScreenProvider } from '../src/app/navigation';
import { episodeComingLabel, nextSeasonLabel, seasonComingLabel, titleComingLabel } from '../src/features/title/comingSoon';
import { episodeKey, initialActionKey, TitleScreen } from '../src/features/title/TitleScreen';
import { remote } from '../src/lib/remote';
import { paths, Router } from '../src/lib/router';
import { initSpatialNavigation } from '../src/platform/spatial';
import { comingSoonMessage, isRetryable } from '../src/player/errors';
import { ToastProvider } from '../src/ui/Toast';

/**
 * "Coming soon" (titles and seasons scheduled by the operator) on the title page: the release date replaces Play
 * and is not focusable, seasons and episodes say when they arrive, and an episode that is not out yet never plays.
 * The data hooks are stubbed; the spatial navigation is the real one (jsdom layout by focus key, as in focus.test).
 */
const data = vi.hoisted(() => ({
  title: null as unknown,
  season: null as unknown,
}));
vi.mock('@viaucloudy/app-core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@viaucloudy/app-core')>();
  return {
    ...actual,
    useApi: () => ({ image: () => null }),
    useTitle: () => ({ data: data.title, isSuccess: true, isError: false, isPending: false, refetch: vi.fn() }),
    useSeason: () => ({ data: data.season, isSuccess: true, isError: false, refetch: vi.fn() }),
    useSimilar: () => ({ data: [], isSuccess: true }),
    useRateTitle: () => ({ mutate: vi.fn() }),
    useSetInMyList: () => ({ mutate: vi.fn() }),
  };
});

const NOW = Date.parse('2026-12-01T12:00:00Z');
const DEC_12 = '2026-12-12T12:00:00.000Z';
const TITLE_ID = '00000000-0000-4000-8000-000000000001';

const layout = new Map<string, [number, number, number, number]>();
function rectOf(el: Element): DOMRect {
  const key = el.getAttribute('data-focus-key');
  const own = key ? layout.get(key) : undefined;
  let box = own ? { l: own[0], t: own[1], r: own[0] + own[2], b: own[1] + own[3] } : null;
  if (!box) {
    for (const child of Array.from(el.querySelectorAll('[data-focus-key]'))) {
      const r = layout.get(child.getAttribute('data-focus-key')!);
      if (!r) continue;
      box = box
        ? { l: Math.min(box.l, r[0]), t: Math.min(box.t, r[1]), r: Math.max(box.r, r[0] + r[2]), b: Math.max(box.b, r[1] + r[3]) }
        : { l: r[0], t: r[1], r: r[0] + r[2], b: r[1] + r[3] };
    }
  }
  const b = box ?? { l: 0, t: 0, r: 0, b: 0 };
  return { x: b.l, y: b.t, left: b.l, top: b.t, right: b.r, bottom: b.b, width: b.r - b.l, height: b.b - b.t, toJSON: () => ({}) } as DOMRect;
}

const CODES: Record<string, number> = { ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Enter: 13 };
const key = (k: string) =>
  act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: k, keyCode: CODES[k], bubbles: true }));
    await new Promise((r) => setTimeout(r, 20));
    window.dispatchEvent(new KeyboardEvent('keyup', { key: k, keyCode: CODES[k], bubbles: true }));
    await new Promise((r) => setTimeout(r, 20));
  });
const focused = () => getCurrentFocusKey();

beforeAll(() => {
  HTMLElement.prototype.getBoundingClientRect = function () {
    return rectOf(this);
  };
  HTMLElement.prototype.scrollTo = () => undefined;
  initSpatialNavigation();
  const detach = remote.listen(window);
  return () => detach();
});
beforeEach(() => {
  // Only the clock: the spatial navigation and the toasts keep their real timers.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  cleanup();
  layout.clear();
  vi.useRealTimers();
  data.title = null;
  data.season = null;
});

const season = (n: number, extra: Partial<SeasonSummary> = {}): SeasonSummary => ({
  id: `00000000-0000-4000-8000-0000000001${String(n).padStart(2, '0')}`,
  seasonNumber: n,
  name: `Season ${n}`,
  episodeCount: 2,
  airDate: null,
  poster: null,
  ...extra,
});

const episode = (n: number, extra: Partial<Episode> = {}): Episode => ({
  id: `00000000-0000-4000-8000-0000000002${String(n).padStart(2, '0')}`,
  titleId: TITLE_ID,
  seasonNumber: 1,
  episodeNumber: n,
  name: `Episode ${n}`,
  overview: null,
  airDate: null,
  runtimeMinutes: 50,
  still: null,
  available: true,
  progress: null,
  positionMs: null,
  completed: false,
  ...extra,
});

function detail(extra: Partial<TitleDetail> = {}): TitleDetail {
  return {
    id: TITLE_ID,
    type: 'show',
    title: 'The Lighthouse Keepers',
    year: 2026,
    maturityLevel: 0,
    contentRating: null,
    runtimeMinutes: null,
    seasonCount: 1,
    genres: ['Drama'],
    images: { poster: null, backdrop: null, thumb: null, logo: null },
    badge: null,
    addedAt: '2026-11-20T10:00:00.000Z',
    comingSoon: null,
    overview: 'A storm, a lamp, two keepers.',
    tagline: null,
    originalTitle: null,
    releaseDate: null,
    endDate: null,
    status: null,
    countries: [],
    studios: [],
    voteAverage: null,
    trailerYoutubeKey: null,
    cast: [],
    crew: [],
    seasons: [season(1)],
    playTarget: null,
    userState: { inMyList: false, rating: null, progress: null },
    availableQualities: [],
    audioLanguages: [],
    subtitleLanguages: [],
    collections: [],
    ...extra,
  };
}

const playTarget = (label = 'Play S1:E1'): PlayTarget => ({ titleId: TITLE_ID, episodeId: episode(1).id, positionMs: 0, label });

function renderTitle(title: TitleDetail, episodes: Episode[]) {
  data.title = title;
  data.season = { season: title.seasons[0], episodes };
  // The actions in a row, the season tabs and the episodes below them.
  layout.set('title-play', [160, 600, 300, 84]);
  layout.set('title-episodes', [500, 600, 260, 84]);
  layout.set('title-mylist', [800, 600, 240, 84]);
  layout.set('title-rate', [1080, 600, 200, 84]);
  title.seasons.forEach((s, i) => layout.set(`season-${s.seasonNumber}`, [160 + i * 260, 900, 240, 64]));
  episodes.forEach((e, i) => layout.set(episodeKey(e.id), [160 + i * 464, 1000, 440, 248]));
  const router = new Router({ initialPath: paths.title(title.id) });
  render(
    <RouterProvider router={router}>
      <ToastProvider>
        <ScreenProvider entry={router.getCurrent()}>
          <TitleScreen titleId={title.id} />
        </ScreenProvider>
      </ToastProvider>
    </RouterProvider>,
  );
  return router;
}

describe('coming soon wording (pure)', () => {
  it('a scheduled title gets the date in place of Play; a playable show announcing a season does not', () => {
    expect(titleComingLabel({ comingSoon: { availableFrom: DEC_12, seasonNumber: null }, playTarget: null }, NOW)).toBe('Coming December 12');
    // Nothing playable, whatever the season: still the date.
    expect(titleComingLabel({ comingSoon: { availableFrom: DEC_12, seasonNumber: 1 }, playTarget: null }, NOW)).toBe('Coming December 12');
    expect(titleComingLabel({ comingSoon: { availableFrom: DEC_12, seasonNumber: 2 }, playTarget: playTarget() }, NOW)).toBeNull();
    expect(titleComingLabel({ comingSoon: null, playTarget: null }, NOW)).toBeNull();
    // The date has passed (a stale page): Play applies again.
    expect(titleComingLabel({ comingSoon: { availableFrom: '2026-11-30T12:00:00Z', seasonNumber: null }, playTarget: null }, NOW)).toBeNull();
    expect(nextSeasonLabel({ comingSoon: { availableFrom: DEC_12, seasonNumber: 2 }, playTarget: playTarget() }, NOW)).toBe('Season 2 · Coming December 12');
    expect(nextSeasonLabel({ comingSoon: { availableFrom: DEC_12, seasonNumber: null }, playTarget: null }, NOW)).toBeNull();
  });

  it('seasons and episodes say when they arrive; released or merely missing ones say nothing', () => {
    expect(seasonComingLabel({ availableFrom: DEC_12 }, NOW)).toBe('Coming December 12');
    expect(seasonComingLabel({ availableFrom: null }, NOW)).toBeNull();
    expect(seasonComingLabel({}, NOW)).toBeNull();
    expect(episodeComingLabel({ available: false, availableFrom: DEC_12 }, NOW)).toBe('Coming December 12');
    expect(episodeComingLabel({ available: false, availableFrom: null }, NOW)).toBeNull();
    expect(episodeComingLabel({ available: true, availableFrom: DEC_12 }, NOW)).toBeNull();
  });

  it('the title page starts on Play, else on the first action after the release date', () => {
    const coming = { availableFrom: DEC_12, seasonNumber: null };
    expect(initialActionKey(detail({ playTarget: playTarget() }), NOW)).toBe('title-play');
    expect(initialActionKey(detail({ comingSoon: coming }), NOW)).toBe('title-episodes');
    expect(initialActionKey(detail({ type: 'movie', seasons: [], comingSoon: coming }), NOW)).toBe('title-mylist');
    // Inconsistent data (a play target on a scheduled title): the date wins, Play is not offered.
    expect(initialActionKey(detail({ comingSoon: coming, playTarget: playTarget() }), NOW)).toBe('title-episodes');
  });

  it('the player shows the server’s coming_soon message without Try again', () => {
    const message = 'Coming soon: available on December 12, 2026.';
    const error: PlaybackError = {
      code: 'unknown',
      message: 'Something went wrong. Please try again.',
      retryable: true,
      cause: new ApiError(403, 'coming_soon', message, { availableFrom: DEC_12 }),
    };
    expect(comingSoonMessage(error)).toBe(message);
    expect(isRetryable(error)).toBe(false);
    expect(comingSoonMessage({ code: 'unknown', message: 'x', cause: new ApiError(500, 'internal', 'boom') })).toBeNull();
    expect(isRetryable({ code: 'unknown', retryable: true })).toBe(true);
  });
});

describe('title page of a scheduled title', () => {
  it('shows "Coming December 12" where Play is, not focusable: focus starts on Episodes and moves along the actions', async () => {
    const episodes = [episode(1, { available: false, availableFrom: DEC_12 }), episode(2, { available: false, availableFrom: DEC_12 })];
    renderTitle(detail({ comingSoon: { availableFrom: DEC_12, seasonNumber: null }, badge: 'Coming Dec 12' }), episodes);

    const label = await screen.findByTestId('title-coming-soon');
    expect(label.textContent).toBe('Coming December 12');
    expect(label.hasAttribute('data-focus-key')).toBe(false);
    expect(screen.queryByTestId('title-play')).toBeNull();
    expect(screen.queryByTestId('title-unavailable')).toBeNull();

    await waitFor(() => expect(focused()).toBe('title-episodes'));
    // Left: the label is not a stop; focus stays on the first action.
    await key('ArrowLeft');
    expect(focused()).toBe('title-episodes');
    await key('ArrowRight');
    expect(focused()).toBe('title-mylist');
    await key('ArrowRight');
    expect(focused()).toBe('title-rate');
  });

  it('a scheduled movie starts on My List', async () => {
    renderTitle(detail({ type: 'movie', seasons: [], runtimeMinutes: 110, comingSoon: { availableFrom: DEC_12, seasonNumber: null } }), []);
    expect((await screen.findByTestId('title-coming-soon')).textContent).toBe('Coming December 12');
    expect(screen.queryByTestId('title-episodes')).toBeNull();
    await waitFor(() => expect(focused()).toBe('title-mylist'));
  });

  it('an episode that is not out yet says when, and OK does not start playback (a short notice instead)', async () => {
    const episodes = [episode(1, { available: false, availableFrom: DEC_12 }), episode(2, { available: false, availableFrom: DEC_12 })];
    const router = renderTitle(detail({ comingSoon: { availableFrom: DEC_12, seasonNumber: null } }), episodes);
    await waitFor(() => expect(focused()).toBe('title-episodes'));

    const card = screen.getByTestId('episode-1');
    expect(card.textContent).toContain('Coming December 12');
    expect(card.getAttribute('aria-label')).toBe('Episode 1, Episode 1, Coming December 12');

    act(() => {
      void setFocus(episodeKey(episodes[0]!.id));
    });
    await waitFor(() => expect(focused()).toBe(episodeKey(episodes[0]!.id)));
    await key('Enter');
    expect(router.getCurrent().path).toBe(paths.title(TITLE_ID));
    expect(screen.getByTestId('toast').textContent).toBe('Episode 1 · Coming December 12');
  });
});

describe('title page of a show announcing its next season', () => {
  it('keeps Play, adds "Season 2 · Coming December 12" to the header and labels the season', async () => {
    const title = detail({
      seasonCount: 2,
      seasons: [season(1), season(2, { availableFrom: DEC_12 })],
      playTarget: playTarget('Resume S1:E2'),
      comingSoon: { availableFrom: DEC_12, seasonNumber: 2 },
    });
    renderTitle(title, [episode(1), episode(2)]);

    expect((await screen.findByTestId('title-next-season')).textContent).toBe('Season 2 · Coming December 12');
    expect(screen.getByTestId('title-play').textContent).toContain('Resume S1:E2');
    expect(screen.queryByTestId('title-coming-soon')).toBeNull();
    await waitFor(() => expect(focused()).toBe('title-play'));

    // Seasons are a dropdown: the button names the season shown; the list says when season 2 comes out.
    expect(screen.getByTestId('season-picker').textContent).toContain('Season 1');
    act(() => {
      void setFocus('season-picker');
    });
    await waitFor(() => expect(focused()).toBe('season-picker'));
    await key('Enter');
    await screen.findByTestId('season-menu');
    await waitFor(() => expect(focused()).toBe('season-option-1'));
    expect(screen.getByTestId('season-2').textContent).toContain('2 episodes · Coming December 12');
    expect(screen.getByTestId('season-1').textContent).not.toContain('Coming');
  });

  it('picks a season from the dropdown, also with more seasons than fit on screen', async () => {
    const seasons = Array.from({ length: 14 }, (_, i) => season(i + 1));
    renderTitle(detail({ seasonCount: 14, seasons, playTarget: playTarget('Play S1:E1') }), [episode(1), episode(2)]);
    await screen.findByTestId('season-picker');
    expect(screen.getByTestId('season-picker').textContent).toContain('Season 1');
    expect(screen.getByText('14 seasons')).toBeTruthy();
    act(() => {
      void setFocus('season-picker');
    });
    await waitFor(() => expect(focused()).toBe('season-picker'));
    await key('Enter');
    await screen.findByTestId('season-menu');
    expect(screen.getAllByRole('radio')).toHaveLength(14);
    act(() => {
      void setFocus('season-option-14');
    });
    await waitFor(() => expect(focused()).toBe('season-option-14'));
    await key('Enter');
    await waitFor(() => expect(screen.queryByTestId('season-menu')).toBeNull());
    expect(screen.getByTestId('season-picker').textContent).toContain('Season 14');
  });

  it('a single scheduled season says so next to its name', async () => {
    renderTitle(detail({ seasons: [season(1, { availableFrom: DEC_12 })], comingSoon: { availableFrom: DEC_12, seasonNumber: null } }), [
      episode(1, { available: false, availableFrom: DEC_12 }),
    ]);
    expect((await screen.findByTestId('season-single')).textContent).toBe('Season 1 · Coming December 12');
  });

  it('episodes watched before keep the watched mark while being watched again', async () => {
    const episodes = [
      episode(1, { watched: true, completed: false, progress: 0.2, positionMs: 600_000 }),
      episode(2, { completed: true }), // a server without `watched`
      episode(3, { watched: false }),
    ];
    renderTitle(detail({ playTarget: playTarget() }), episodes);
    const card = async (n: number) => (await screen.findByTestId(`episode-${n}`)).closest('[aria-label]') ?? screen.getByTestId(`episode-${n}`);
    expect((await card(1)).querySelector('.episode-watched')).not.toBeNull();
    expect((await card(2)).querySelector('.episode-watched')).not.toBeNull();
    expect((await card(3)).querySelector('.episode-watched')).toBeNull();
  });

  it('an episode released already still plays', async () => {
    const episodes = [episode(1), episode(2)];
    const router = renderTitle(detail({ playTarget: playTarget() }), episodes);
    await waitFor(() => expect(focused()).toBe('title-play'));
    act(() => {
      void setFocus(episodeKey(episodes[1]!.id));
    });
    await waitFor(() => expect(focused()).toBe(episodeKey(episodes[1]!.id)));
    await key('Enter');
    expect(router.getCurrent().path).toContain('/watch/');
  });
});
