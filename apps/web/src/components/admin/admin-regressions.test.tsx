import { act, renderHook, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError } from '@viaucloudy/api-client';
import { queryKeys } from '@viaucloudy/app-core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DataTable } from '@/components/ui';
import { systemInfo } from '../../../test/billing-fixtures';
import { FakeApi } from '../../../test/fake-api';
import { makeMe, makeProfile } from '../../../test/fixtures';
import { navigation, setLocation } from '../../../test/navigation';
import { renderApp, renderUi } from '../../../test/render';
import { AdminPage, DetailLoadError, PathText } from './admin-ui';
import { ADMIN_IDS, makeActiveSession, makeAdminTitle, makeAdminTitleDetail, makeLibrary } from './admin.fixtures';
import { BarChart } from './charts';
import { TitlePicker, type PickedTitle } from './collections/title-picker';
import { AUDIT_ACTION_FILTERS, auditActionLabel, languageName } from './format';
import { videoCount } from './libraries/folder-browser-dialog';
import { LibrariesView } from './libraries/libraries-view';
import { LibraryDialog } from './libraries/library-dialog';
import { METADATA_CATCH_UP_MS, ScanState, useMetadataCatchUp } from './libraries/library-parts';
import { SessionsView } from './sessions/sessions-view';
import { TitleMediaFiles } from './titles/title-media-files';
import { TitlesView } from './titles/titles-view';

/**
 * Regression tests for problems found while verifying the admin dashboard against a live server
 * (each `it` names what went wrong).
 */

const owner = (profile: ReturnType<typeof makeProfile> | null = null) => makeMe({ role: 'owner', profile });

afterEach(() => {
  vi.useRealTimers();
});

describe('tables on phones', () => {
  it('keep absolutely positioned (sr-only) cell content inside their scroll box instead of widening the page', () => {
    renderUi(
      <DataTable
        caption="Things"
        rowKey={(r: { id: string }) => r.id}
        data={[{ id: 'a' }]}
        columns={[{ id: 'actions', header: <span className="sr-only">Actions</span>, cell: () => 'x' }]}
      />,
    );
    const scrollBox = screen.getByRole('table', { name: 'Things' }).parentElement!;
    expect(scrollBox.className).toContain('overflow-x-auto');
    // A positioned scroll box is the containing block of its absolutely positioned descendants.
    expect(scrollBox.className).toMatch(/(^|\s)relative(\s|$)/);
  });
});

describe('<AdminPage> header', () => {
  it('lets many actions wrap below the title instead of squeezing it to one letter per line (tablets)', () => {
    renderUi(
      <AdminPage title="The Lighthouse Accord" actions={<button type="button">Fix match</button>}>
        content
      </AdminPage>,
    );
    const titleBox = screen.getByRole('heading', { level: 1, name: 'The Lighthouse Accord' }).parentElement!;
    expect(titleBox.className).toContain('sm:min-w-[min(100%,20rem)]');
    expect(titleBox.parentElement!.className).toContain('sm:flex-wrap');
  });
});

describe('single-column lists with truncated text', () => {
  it('use shrinkable tracks (grid-cols-1), so long names truncate instead of pushing controls out of view', () => {
    const titles: PickedTitle[] = [{ id: 't1', title: 'The Cartographer’s Daughter, Extended Edition', year: 2014, type: 'movie', poster: null }];
    renderApp(<TitlePicker value={titles} onChange={() => undefined} />, { me: owner() });
    expect(screen.getByRole('list', { name: 'Titles in this collection' }).className).toContain('grid-cols-1');
  });
});

describe('<TitlePicker> keyboard reordering', () => {
  const titles: PickedTitle[] = [
    { id: 't1', title: 'Sunday Kites', year: 2017, type: 'movie', poster: null },
    { id: 't2', title: 'Paper Comets', year: 2022, type: 'movie', poster: null },
    { id: 't3', title: 'Lanternfall', year: 2021, type: 'movie', poster: null },
  ];

  function Harness({ initial }: { initial: PickedTitle[] }) {
    const [value, setValue] = useState(initial);
    return <TitlePicker value={value} onChange={setValue} />;
  }

  it('keeps focus on the moved row, also when it reaches the end of the list (its arrow becomes disabled)', async () => {
    renderApp(<Harness initial={titles} />, { me: owner() });
    const down = screen.getByRole('button', { name: 'Move Sunday Kites down' });
    down.focus();
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(document.activeElement).toHaveAccessibleName('Move Sunday Kites down'));
    await userEvent.keyboard('{Enter}');
    const list = screen.getByRole('list', { name: 'Titles in this collection' });
    expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      expect.stringContaining('Paper Comets'),
      expect.stringContaining('Lanternfall'),
      expect.stringContaining('Sunday Kites'),
    ]);
    // Last row: "down" is disabled, so focus moves to its "up" arrow instead of falling back to <body>.
    await waitFor(() => expect(document.activeElement).toHaveAccessibleName('Move Sunday Kites up'));
  });

  it('moves focus to the next row (or the search field) when a title is removed', async () => {
    renderApp(<Harness initial={titles.slice(0, 2)} />, { me: owner() });
    await userEvent.click(screen.getByRole('button', { name: 'Remove Sunday Kites' }));
    await waitFor(() => expect(document.activeElement).toHaveAccessibleName('Remove Paper Comets'));
    await userEvent.click(screen.getByRole('button', { name: 'Remove Paper Comets' }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('searchbox', { name: 'Add titles' })));
  });
});

describe('<LibrariesView>', () => {
  it('scrolls to the Unmatched files panel for #unmatched-files once the libraries have loaded', async () => {
    setLocation('/admin/libraries#unmatched-files');
    window.location.hash = '#unmatched-files';
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView');
    const api = new FakeApi()
      .on('GET', '/system/info', () => systemInfo())
      .on('GET', '/admin/libraries', () => [makeLibrary({ unmatchedCount: 2 })])
      .on('GET', '/admin/media-files', () => ({ items: [], nextCursor: null }));
    renderApp(<LibrariesView />, { api, me: owner() });
    const panel = await screen.findByRole('region', { name: 'Unmatched files' });
    await waitFor(() => expect(scroll.mock.contexts).toContain(panel));
    scroll.mockRestore();
    window.location.hash = '';
  });

  it('shows the end of long folder paths (the folder itself), with the full path as tooltip', async () => {
    const path = '/volume1/video/a-very-long-share-name/with/many/levels/Documentaries';
    renderUi(<PathText path={path} />);
    const el = screen.getByTitle(path);
    expect(el.className).toContain('[direction:rtl]');
    expect(el.querySelector('bdi')?.getAttribute('dir')).toBe('ltr');
    expect(el).toHaveTextContent(path);
  });

  it('does not say "No videos" for a folder that only holds sub-folders', () => {
    expect(videoCount(0)).toBe('No videos directly inside');
    expect(videoCount(1)).toBe('1 video');
    expect(videoCount(1200)).toBe('1,200 videos');
  });

  it('only announces the scan state, not every percent and file name', () => {
    const library = makeLibrary();
    renderUi(
      <ScanState
        library={library}
        scan={{ ...library.scan, state: 'scanning', progress: 0.42, currentPath: '/media/Movies/Inception (2010)/Inception.mkv' }}
      />,
    );
    const live = document.querySelector('[aria-live]')!;
    expect(live).toHaveTextContent(/Scanning/);
    expect(live.querySelector('[aria-hidden="true"]:not(svg)')).toHaveTextContent('· 42%');
    expect(live).not.toHaveTextContent('Inception');
    expect(screen.getByRole('progressbar', { name: 'Scan of Movies' })).toHaveAttribute('aria-valuenow', '42');
  });
});

describe('<LibraryDialog> (edit)', () => {
  it('keeps what is being typed when the library is refetched (the page polls every 2 s while scanning)', async () => {
    const api = new FakeApi().on('GET', '/system/info', () => systemInfo());
    const scanning = (progress: number) => makeLibrary({ scan: { ...makeLibrary().scan, state: 'scanning', progress } });
    const { rerender } = renderApp(<LibraryDialog open library={scanning(0.1)} onOpenChange={() => undefined} />, { api, me: owner() });
    const dialog = await screen.findByRole('dialog', { name: 'Edit Movies' });
    const name = within(dialog).getByRole('textbox', { name: 'Name' });
    await userEvent.clear(name);
    await userEvent.type(name, 'Films');
    rerender(<LibraryDialog open library={scanning(0.6)} onOpenChange={() => undefined} />);
    expect(within(dialog).getByRole('textbox', { name: 'Name' })).toHaveValue('Films');
  });
});

describe('useMetadataCatchUp', () => {
  it('refreshes library counts, titles and stats again after a scan finished (metadata lookups land later)', () => {
    vi.useFakeTimers();
    const queryClient = new QueryClient();
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries').mockResolvedValue();
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
    const { rerender } = renderHook(({ scanning }) => useMetadataCatchUp(scanning), { wrapper, initialProps: { scanning: true } });
    rerender({ scanning: true });
    expect(invalidate).not.toHaveBeenCalled();
    rerender({ scanning: false });
    expect(invalidate).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(METADATA_CATCH_UP_MS[0]));
    const keys = invalidate.mock.calls.map(([filters]) => JSON.stringify(filters?.queryKey));
    expect(keys).toEqual(
      expect.arrayContaining([
        JSON.stringify(queryKeys.admin.librariesAll()),
        JSON.stringify(queryKeys.admin.titlesAll()),
        JSON.stringify(queryKeys.admin.stats()),
      ]),
    );
    act(() => vi.advanceTimersByTime(METADATA_CATCH_UP_MS[1]));
    expect(invalidate).toHaveBeenCalledTimes(6);
    // Not when nothing was scanning.
    invalidate.mockClear();
    rerender({ scanning: false });
    act(() => vi.advanceTimersByTime(20_000));
    expect(invalidate).not.toHaveBeenCalled();
  });
});

describe('<TitlesView> filters and the address bar', () => {
  it('takes new filters from the URL when the page is opened again with other ones (sidebar "Titles" link)', async () => {
    setLocation('/admin/titles?status=unmatched');
    const searches: string[] = [];
    const api = new FakeApi()
      .on('GET', '/system/info', () => systemInfo())
      .on('GET', '/admin/libraries', () => [makeLibrary()])
      .on('GET', '/admin/titles', ({ url }) => {
        searches.push(url.search);
        return { items: [makeAdminTitle()], nextCursor: null };
      });
    const { rerender } = renderApp(<TitlesView />, { api, me: owner() });
    await screen.findByRole('table', { name: 'Titles' });
    expect(screen.getByRole('combobox', { name: 'Status' })).toHaveTextContent('Unmatched');
    // Same route, other query: Next keeps the component mounted.
    navigation.search = '';
    rerender(<TitlesView />);
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Status' })).toHaveTextContent('Any status'));
    await waitFor(() => expect(searches.at(-1)).not.toContain('status='));
  });
});

describe('audit log labels', () => {
  it('name the library scan and file actions instead of showing raw ids', () => {
    expect(auditActionLabel('library.scan')).toBe('Started a library scan');
    expect(auditActionLabel('library.scan_all')).toBe('Scanned all libraries');
    expect(auditActionLabel('media_file.assign')).toBe('Assigned a file');
    expect(auditActionLabel('media_file.ignore')).toBe('Ignored a file');
    expect(AUDIT_ACTION_FILTERS.map((f) => f.value)).toContain('media_file');
  });
});

describe('<BarChart>', () => {
  it('has no focusable links hidden from sight: linked labels are visible links, values are read with them', () => {
    renderApp(
      <BarChart
        caption="Most watched"
        unit="Plays"
        data={[
          { id: 'a', label: 'Lanternfall', value: 4, valueLabel: '4 plays', href: '/admin/titles/a' },
          { id: 'b', label: 'Copperline', value: 2 },
        ]}
      />,
      { me: owner() },
    );
    const list = screen.getByRole('list', { name: 'Most watched' });
    const links = within(list).getAllByRole('link');
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAccessibleName('Lanternfall');
    expect(links[0]).not.toHaveAttribute('tabindex', '-1');
    expect(links[0]!.closest('[aria-hidden="true"]')).toBeNull();
    expect(within(list).getAllByRole('listitem')[1]).toHaveTextContent('Copperline: 2 plays');
    expect(screen.queryByRole('table')).toBeNull();
  });
});

describe('<DetailLoadError>', () => {
  it('offers the way back for a deleted item instead of a pointless "Try again"', async () => {
    const onRetry = vi.fn();
    renderApp(
      <DetailLoadError
        error={new ApiError(404, 'not_found', 'Title not found')}
        noun="title"
        back={{ href: '/admin/titles', label: 'Titles' }}
        onRetry={onRetry}
      />,
      { me: owner() },
    );
    expect(screen.getByText('This title does not exist')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to titles' })).toHaveAttribute('href', '/admin/titles');
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('keeps "Try again" for other failures', async () => {
    const onRetry = vi.fn();
    renderApp(
      <DetailLoadError error={new TypeError('fetch failed')} noun="member" back={{ href: '/admin/users', label: 'Users' }} onRetry={onRetry} />,
      { me: owner() },
    );
    expect(screen.getByText('This member could not load')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalled();
  });
});

describe('<SessionsView>', () => {
  it('does not read out the "last update" time every 5 seconds (it is not a live region)', async () => {
    const api = new FakeApi().on('GET', '/system/info', () => systemInfo()).on('GET', '/admin/sessions', () => [makeActiveSession()]);
    renderApp(<SessionsView />, { api, me: owner() });
    const lastUpdate = await screen.findByText(/last update/);
    expect(lastUpdate.closest('[aria-live]')).toBeNull();
    expect(screen.getByText(/transcoding/).closest('[aria-live]')).not.toBeNull();
  });
});

describe('<TitleMediaFiles> audio and subtitle languages', () => {
  const file = {
    id: 'ffffffff-0000-4000-8000-000000000001',
    path: '/media/Movies/Harbor Lights (2021)/Harbor Lights (2021).mkv',
    episodeId: null,
    seasonNumber: null,
    episodeNumber: null,
    sizeBytes: 1_000_000,
    durationMs: 60_000,
    container: 'matroska,webm',
    videoCodec: 'h264',
    width: 1920,
    height: 1080,
    hdr: 'sdr' as const,
    edition: null,
    matchStatus: 'matched' as const,
    isMissing: false,
    addedAt: '2026-01-02T03:04:05.000Z',
  };
  const apiFor = (probeError: string | null) =>
    new FakeApi()
      .on('GET', '/system/info', () => systemInfo())
      .on('GET', '/admin/media-files', () => ({ items: [{ id: file.id, probeError }], nextCursor: null }))
      .on('GET', `/titles/${ADMIN_IDS.title}`, () => ({ id: ADMIN_IDS.title, audioLanguages: ['en', 'fr'], subtitleLanguages: ['en'] }));

  it('lists them from the catalog when a profile is selected and the title is playable', async () => {
    const api = apiFor(null);
    renderApp(<TitleMediaFiles title={makeAdminTitleDetail({ mediaFiles: [file] })} />, { api, me: owner(makeProfile()) });
    expect(await screen.findByText('English, French')).toBeInTheDocument();
    expect(screen.getByText('Subtitle languages (embedded and sidecar files)')).toBeInTheDocument();
  });

  it('does not ask the catalog for a title whose files all failed to probe (it would answer 404)', async () => {
    const api = apiFor('Invalid data found when processing input');
    renderApp(<TitleMediaFiles title={makeAdminTitleDetail({ mediaFiles: [file] })} />, { api, me: owner(makeProfile()) });
    expect(await screen.findByText(/Probe failed:/)).toBeInTheDocument();
    expect(api.calls.some((c) => c.path === `/titles/${ADMIN_IDS.title}`)).toBe(false);
    expect(screen.queryByText('Audio languages')).toBeNull();
  });

  it('names languages in English', () => {
    expect(languageName('fr')).toBe('French');
    expect(languageName('pt-BR')).toBe('Brazilian Portuguese');
    expect(languageName('zz-invalid-code-')).toBe('zz-invalid-code-');
  });
});
