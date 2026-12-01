import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Episode, SeasonEpisodes, SeasonSummary } from '@viaucloudy/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeApi } from '../../../test/fake-api';
import { makeMe } from '../../../test/fixtures';
import { setLocation } from '../../../test/navigation';
import { renderApp } from '../../../test/render';
import { makeCard, makeDetail, mockPointer } from './catalog.fixtures';
import { PreviewCard } from './preview-card';
import { TitleView } from './title-view';

// Noon UTC, so the day is December 12 in every test time zone.
const RELEASE = '2026-12-12T12:00:00.000Z';

const MOVIE = makeCard(3, {
  title: 'Lanternfall',
  badge: 'Coming Dec 12',
  comingSoon: { availableFrom: RELEASE, seasonNumber: null },
});

const SHOW = makeCard(4, {
  type: 'show',
  title: 'Paper Comets',
  runtimeMinutes: null,
  seasonCount: 2,
  badge: 'Season 2 on Dec 12',
  comingSoon: { availableFrom: RELEASE, seasonNumber: 2 },
});
const season = (n: number, overrides: Partial<SeasonSummary> = {}): SeasonSummary => ({
  id: `aaaaaaaa-aaaa-4aaa-8aaa-00000000000${n}`,
  seasonNumber: n,
  name: `Season ${n}`,
  episodeCount: 2,
  airDate: '2020-01-01',
  poster: null,
  ...overrides,
});
const episode = (s: number, e: number, overrides: Partial<Episode> = {}): Episode => ({
  id: `bbbbbbbb-bbbb-4bbb-8bbb-0000000000${s}${e}`,
  titleId: SHOW.id,
  seasonNumber: s,
  episodeNumber: e,
  name: `Episode ${s}.${e}`,
  overview: null,
  airDate: '2020-01-01',
  runtimeMinutes: 42,
  still: null,
  available: true,
  progress: null,
  positionMs: null,
  completed: false,
  ...overrides,
});

function movieApi() {
  return new FakeApi()
    .on('GET', `/titles/${MOVIE.id}`, () => makeDetail(MOVIE, { playTarget: null }))
    .on('GET', `/titles/${MOVIE.id}/similar`, () => [])
    .on('GET', '/catalog/genres', () => []);
}

function showApi() {
  const detail = makeDetail(SHOW, {
    seasons: [season(1), season(2, { availableFrom: RELEASE })],
    playTarget: { titleId: SHOW.id, episodeId: episode(1, 1).id, positionMs: 0, label: 'Play S1:E1' },
  });
  return new FakeApi()
    .on('GET', `/titles/${SHOW.id}`, () => detail)
    .on('GET', `/titles/${SHOW.id}/seasons/1`, (): SeasonEpisodes => ({
      season: season(1),
      episodes: [episode(1, 1), episode(1, 2)],
    }))
    .on('GET', `/titles/${SHOW.id}/seasons/2`, (): SeasonEpisodes => ({
      season: season(2, { availableFrom: RELEASE }),
      episodes: [
        episode(2, 1, { available: false, availableFrom: RELEASE }),
        episode(2, 2, { available: false, availableFrom: RELEASE }),
      ],
    }))
    .on('GET', `/titles/${SHOW.id}/similar`, () => [])
    .on('GET', '/catalog/genres', () => []);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-01T12:00:00.000Z') });
  vi.spyOn(window, 'matchMedia').mockImplementation(mockPointer(false));
});
afterEach(() => vi.useRealTimers());

describe('coming soon on the title page', () => {
  it('shows a scheduled title’s release date instead of Play, keeping My List and rating', async () => {
    setLocation(`/title/${MOVIE.id}`);
    renderApp(<TitleView id={MOVIE.id} />, { me: makeMe(), api: movieApi() });
    expect(await screen.findByRole('heading', { level: 1, name: 'Lanternfall' })).toBeInTheDocument();
    const label = screen.getByText('Coming December 12');
    expect(label.closest('a, button')).toBeNull();
    expect(screen.queryByRole('link', { name: /^(Play|Resume)/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Not available yet' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add to My List' })).toBeEnabled();
    const rating = screen.getByRole('group', { name: 'Rate Lanternfall' });
    expect(within(rating).getAllByRole('button').length).toBeGreaterThan(0);
  });

  it('announces a show’s next season, labels the season and its episodes, and keeps Play', async () => {
    setLocation(`/title/${SHOW.id}`);
    renderApp(<TitleView id={SHOW.id} />, { me: makeMe(), api: showApi() });
    expect(await screen.findByRole('heading', { level: 1, name: 'Paper Comets' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Play S1:E1: Paper Comets' })).toBeInTheDocument();
    expect(screen.getByText('Season 2 · Coming December 12')).toBeInTheDocument();

    const episodes = await screen.findByRole('region', { name: 'Episodes' });
    expect(await within(episodes).findByText('Episode 1.1')).toBeInTheDocument();
    await userEvent.click(within(episodes).getByRole('combobox', { name: 'Season' }));
    await userEvent.click(await screen.findByRole('option', { name: /Season 2 · Coming December 12/ }));
    expect(await within(episodes).findByText('Episode 2.1')).toBeInTheDocument();
    // (drawn once for phones and once for wider screens)
    expect(within(episodes).getAllByText('Coming December 12')).toHaveLength(4);
    expect(within(episodes).queryByRole('link', { name: /Episode 2\./ })).not.toBeInTheDocument();
    expect(within(episodes).queryByText('Not available yet')).not.toBeInTheDocument();
  });
});

describe('coming soon in the hover preview', () => {
  it('replaces the Play button with the release date', async () => {
    setLocation('/browse');
    renderApp(
      <PreviewCard item={MOVIE} edge="start" cardBox={{ width: 240, height: 135 }} onClose={() => undefined} />,
      { me: makeMe(), api: movieApi() },
    );
    const preview = screen.getByRole('group', { name: 'Lanternfall preview' });
    expect(within(preview).getByText('Coming December 12')).toBeInTheDocument();
    expect(within(preview).queryByRole('link', { name: /^Play / })).not.toBeInTheDocument();
    expect(within(preview).getByRole('button', { name: 'Add to My List' })).toBeInTheDocument();
  });
});
