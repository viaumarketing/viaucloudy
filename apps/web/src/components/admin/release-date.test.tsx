import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AdminSeason, AdminTitleDetail } from '@viaucloudy/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { systemInfo } from '../../../test/billing-fixtures';
import { FakeApi } from '../../../test/fake-api';
import { makeMe } from '../../../test/fixtures';
import { setLocation } from '../../../test/navigation';
import { renderApp } from '../../../test/render';
import { ADMIN_IDS, makeAdminTitleDetail } from './admin.fixtures';
import { isoToLocalInput, localInputToIso } from './titles/release-date';
import { TitleDetailView } from './titles/title-detail-view';

const owner = () => makeMe({ role: 'owner', profile: null });
const SEASON_2 = 'abababab-0000-4000-8000-000000000002';
// Noon UTC, so the day is December 12 in every test time zone.
const RELEASE = '2026-12-12T12:00:00.000Z';

const season = (n: number, overrides: Partial<AdminSeason> = {}): AdminSeason => ({
  id: n === 2 ? SEASON_2 : `abababab-0000-4000-8000-00000000000${n}`,
  seasonNumber: n,
  name: `Season ${n}`,
  overview: null,
  airDate: '2025-01-01',
  poster: null,
  isHidden: false,
  availableFrom: null,
  episodeCount: 0,
  availableEpisodeCount: 0,
  episodes: [],
  ...overrides,
});

function titleApi(initial: AdminTitleDetail) {
  let current = initial;
  const api = new FakeApi()
    .on('GET', '/system/info', () => systemInfo())
    .on('GET', `/admin/titles/${ADMIN_IDS.title}`, () => current)
    .on('PATCH', `/admin/titles/${ADMIN_IDS.title}`, ({ body }) => {
      current = { ...current, ...(body as Partial<AdminTitleDetail>) };
      return current;
    })
    .on('PATCH', `/admin/seasons/${SEASON_2}`, ({ body }) => {
      const { availableFrom } = body as { availableFrom: string | null };
      current = {
        ...current,
        seasons: current.seasons.map((s) => (s.id === SEASON_2 ? { ...s, availableFrom } : s)),
      };
      return current;
    });
  return api;
}

const lastCall = (api: FakeApi, method: string, path: string) =>
  [...api.calls].reverse().find((c) => c.method === method && c.path === path);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-01T12:00:00.000Z') });
  setLocation(`/admin/titles/${ADMIN_IDS.title}`);
});
afterEach(() => vi.useRealTimers());

describe('release date helpers', () => {
  it('round-trips a datetime-local value through ISO in the browser’s time zone', () => {
    const local = '2026-12-12T15:30';
    const iso = localInputToIso(local);
    expect(iso).toBe(new Date(local).toISOString());
    expect(isoToLocalInput(iso)).toBe(local);
    expect(localInputToIso('')).toBeNull();
    expect(isoToLocalInput(null)).toBe('');
  });
});

describe('<TitleDetailView> release date', () => {
  it('schedules a title, then releases it now', async () => {
    const api = titleApi(makeAdminTitleDetail());
    renderApp(<TitleDetailView titleId={ADMIN_IDS.title} />, { api, me: owner() });
    const panel = await screen.findByRole('region', { name: 'Release date' });
    expect(within(panel).getByText('Available now')).toBeInTheDocument();
    expect(within(panel).getByText(/Before this date the title shows as Coming Soon and cannot be played/)).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'Release now' })).toBeDisabled();

    fireEvent.change(within(panel).getByLabelText('Release date'), { target: { value: '2026-12-12T15:30' } });
    await userEvent.click(within(panel).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(lastCall(api, 'PATCH', `/admin/titles/${ADMIN_IDS.title}`)?.body).toEqual({
        availableFrom: new Date('2026-12-12T15:30').toISOString(),
      }),
    );
    expect(await within(panel).findByText(/^Scheduled for December 12, 2026/)).toBeInTheDocument();
    expect(within(panel).getByText('Coming December 12')).toBeInTheDocument();

    await userEvent.click(within(panel).getByRole('button', { name: 'Release now' }));
    await waitFor(() =>
      expect(lastCall(api, 'PATCH', `/admin/titles/${ADMIN_IDS.title}`)?.body).toEqual({ availableFrom: null }),
    );
    expect(await within(panel).findByText('Available now')).toBeInTheDocument();
  });

  it('schedules a season and clears its date', async () => {
    const api = titleApi(
      makeAdminTitleDetail({ type: 'show', seasonCount: 2, seasons: [season(1), season(2)] }),
    );
    renderApp(<TitleDetailView titleId={ADMIN_IDS.title} />, { api, me: owner() });
    const panel = await screen.findByRole('region', { name: 'Seasons & episodes' });
    fireEvent.change(within(panel).getByLabelText('Release date of Season 2'), {
      target: { value: '2026-12-12T12:00' },
    });
    await userEvent.click(within(panel).getByRole('button', { name: 'Schedule Season 2' }));
    await waitFor(() =>
      expect(lastCall(api, 'PATCH', `/admin/seasons/${SEASON_2}`)?.body).toEqual({
        availableFrom: new Date('2026-12-12T12:00').toISOString(),
      }),
    );
    expect(await within(panel).findByText('Coming December 12')).toBeInTheDocument();

    await userEvent.click(within(panel).getByRole('button', { name: 'Clear the release date of Season 2' }));
    await waitFor(() =>
      expect(lastCall(api, 'PATCH', `/admin/seasons/${SEASON_2}`)?.body).toEqual({ availableFrom: null }),
    );
    await waitFor(() => expect(within(panel).queryByText('Coming December 12')).not.toBeInTheDocument());
    expect(api.calls.some((c) => c.method === 'PATCH' && c.path.startsWith('/admin/titles/'))).toBe(false);
  });

  it('shows a scheduled title’s date in its header', async () => {
    const api = titleApi(makeAdminTitleDetail({ availableFrom: RELEASE }));
    renderApp(<TitleDetailView titleId={ADMIN_IDS.title} />, { api, me: owner() });
    const panel = await screen.findByRole('region', { name: 'Release date' });
    expect(within(panel).getByLabelText('Release date')).toHaveValue(isoToLocalInput(RELEASE));
    expect(screen.getAllByText('Coming December 12')).toHaveLength(2);
    expect(within(panel).getByRole('button', { name: 'Save' })).toBeDisabled();
  });
});
