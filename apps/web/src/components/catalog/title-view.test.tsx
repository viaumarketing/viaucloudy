import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Episode, SeasonEpisodes } from '@viaucloudy/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeApi, Reply } from '../../../test/fake-api';
import { makeMe } from '../../../test/fixtures';
import { navigation, setLocation } from '../../../test/navigation';
import { renderApp } from '../../../test/render';
import { makeCard, makeDetail, mockPointer, titleId } from './catalog.fixtures';
import { defaultSeason, seasonFromLabel } from './episodes';
import { TitleModal } from './title-modal';
import { TitleView } from './title-view';

const SHOW = makeCard(1, { type: 'show', title: 'Harbor Lights', runtimeMinutes: null, seasonCount: 2 });
const season = (n: number) => ({
  id: `aaaaaaaa-aaaa-4aaa-8aaa-00000000000${n}`,
  seasonNumber: n,
  name: `Season ${n}`,
  episodeCount: 2,
  airDate: '2020-01-01',
  poster: null,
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

function showApi() {
  const detail = makeDetail(SHOW, {
    seasons: [season(1), season(2)],
    playTarget: { titleId: SHOW.id, episodeId: episode(2, 1).id, positionMs: 90_000, label: 'Resume S2:E1' },
    userState: { inMyList: false, rating: null, progress: 0.4 },
    cast: [
      { id: titleId(77), name: 'Mara Quill', role: 'cast', character: 'The Keeper', profileImage: null },
    ],
  });
  return new FakeApi()
    .on('GET', `/titles/${SHOW.id}`, () => detail)
    .on('GET', `/titles/${SHOW.id}/seasons/1`, (): SeasonEpisodes => ({
      season: season(1),
      episodes: [
        episode(1, 1, { completed: true, progress: 1 }),
        episode(1, 2, { completed: true, progress: 1 }),
      ],
    }))
    .on('GET', `/titles/${SHOW.id}/seasons/2`, (): SeasonEpisodes => ({
      season: season(2),
      episodes: [
        episode(2, 1, { progress: 0.4, positionMs: 90_000 }),
        episode(2, 2, { available: false, airDate: '2999-01-01' }),
      ],
    }))
    .on('GET', `/titles/${SHOW.id}/similar`, () => [makeCard(5, { title: 'Quiet Tide' })])
    .on('GET', '/catalog/genres', () => []);
}

beforeEach(() => {
  vi.spyOn(window, 'matchMedia').mockImplementation(mockPointer(false));
  setLocation(`/title/${SHOW.id}`);
});

describe('<TitleView>', () => {
  it('opens the season the Play button continues, with resume, start over and episode states', async () => {
    renderApp(<TitleView id={SHOW.id} />, { me: makeMe(), api: showApi() });
    expect(await screen.findByRole('heading', { level: 1, name: 'Harbor Lights' })).toBeInTheDocument();
    const resume = screen.getByRole('link', { name: 'Resume S2:E1: Harbor Lights' });
    expect(resume.getAttribute('href')).toBe(
      `/watch/${SHOW.id}?episode=${episode(2, 1).id}&t=90&from=%2Ftitle%2F${SHOW.id}`,
    );
    expect(screen.getByRole('link', { name: 'Start Harbor Lights over' }).getAttribute('href')).toContain(
      't=0',
    );
    expect(screen.getByText('40% watched')).toBeInTheDocument();

    const episodes = await screen.findByRole('region', { name: 'Episodes' });
    expect(
      within(episodes).getByRole('link', { name: /Play S2:E1, Episode 2\.1, 42m, 40% watched/ }),
    ).toBeInTheDocument();
    // An announced episode is listed but cannot be played.
    expect(within(episodes).getByText('Episode 2.2')).toBeInTheDocument();
    expect(within(episodes).queryByRole('link', { name: /Episode 2\.2/ })).not.toBeInTheDocument();
    // (drawn once for phones and once for wider screens)
    expect(within(episodes).getAllByText(/^Coming /).length).toBeGreaterThan(0);
    // Starring line, cast & crew and the details all link to the person.
    for (const link of screen.getAllByRole('link', { name: /Mara Quill/ }))
      expect(link).toHaveAttribute('href', `/person/${titleId(77)}`);
  });

  it('switches seasons and remembers the season in the URL', async () => {
    const replace = vi.spyOn(window.history, 'replaceState');
    renderApp(<TitleView id={SHOW.id} />, { me: makeMe(), api: showApi() });
    await screen.findByRole('region', { name: 'Episodes' });
    await userEvent.click(await screen.findByRole('combobox', { name: 'Season' }));
    await userEvent.click(await screen.findByRole('option', { name: /Season 1/ }));
    expect(await screen.findByText('Episode 1.1')).toBeInTheDocument();
    expect(screen.getAllByText('Watched').length).toBeGreaterThan(0);
    expect(replace.mock.lastCall?.[2]).toBe(`/title/${SHOW.id}?season=1`);
  });

  it('explains a title this profile cannot see', async () => {
    const api = new FakeApi().on('GET', `/titles/${SHOW.id}`, () => {
      throw Reply.error(404, 'not_found');
    });
    renderApp(<TitleView id={SHOW.id} />, { me: makeMe(), api });
    expect(await screen.findByRole('heading', { name: 'This title isn’t available' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Browse titles' })).toHaveAttribute('href', '/browse');
  });

  it('picks the default season from the play target label', () => {
    expect(seasonFromLabel('Resume S12:E3')).toBe(12);
    expect(seasonFromLabel('Play')).toBeNull();
    expect(defaultSeason({ seasons: [season(0), season(1)], playTarget: null })).toBe(1);
    expect(
      defaultSeason({
        seasons: [season(1)],
        playTarget: { titleId: SHOW.id, episodeId: null, positionMs: 0, label: 'Play S3:E1' },
      }),
    ).toBe(1);
  });
});

describe('<TitleModal>', () => {
  it('shows the details in a dialog that goes back when closed, and nothing once the route moved on', async () => {
    const { rerender } = renderApp(<TitleModal id={SHOW.id} />, { me: makeMe(), api: showApi() });
    const dialog = await screen.findByRole('dialog', { name: 'Harbor Lights' });
    expect(within(dialog).getByRole('heading', { level: 1, name: 'Harbor Lights' })).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(navigation.router.back).toHaveBeenCalledTimes(1);

    setLocation(`/person/${titleId(77)}`);
    rerender(<TitleModal id={SHOW.id} />);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
});
