import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeApi } from '../../../test/fake-api';
import { makeMe } from '../../../test/fixtures';
import { setLocation } from '../../../test/navigation';
import { renderApp } from '../../../test/render';
import { makeCard, makeCards, makeDetail, makeRow, mockPointer, titleId } from './catalog.fixtures';
import { CatalogRow } from './catalog-row';
import { HomeView } from './home-view';
import { watchHref } from './links';
import { MyListView } from './my-list-view';

const width = window.innerWidth;

beforeEach(() => {
  // 1024 px: five cards per row (design tokens).
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1024 });
  setLocation('/browse');
});
afterEach(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
});

const cardLinks = (region: HTMLElement) =>
  within(region)
    .getAllByRole('link')
    .filter((a) => a.hasAttribute('data-card-link'));

describe('<CatalogRow> with a mouse', () => {
  beforeEach(() => {
    vi.spyOn(window, 'matchMedia').mockImplementation(mockPointer(true));
  });

  it('pages through whole pages and fetches the next page of the row ahead of time', async () => {
    const api = new FakeApi().on('GET', '/catalog/rows/trending', ({ url }) => {
      expect(url.searchParams.get('cursor')).toBe('cursor-1');
      return {
        id: 'trending',
        title: 'Trending Now',
        kind: 'standard',
        items: makeCards(9, 4),
        nextCursor: null,
      };
    });
    renderApp(<CatalogRow row={makeRow({ hasMore: true, nextCursor: 'cursor-1' })} />, { me: makeMe(), api });
    const region = await screen.findByRole('region', { name: 'Trending Now' });
    expect(cardLinks(region)).toHaveLength(8);
    expect(screen.queryByRole('button', { name: /previous titles/i })).not.toBeInTheDocument();

    // Fewer than two pages left: the second page is requested at once.
    await waitFor(() => expect(cardLinks(region)).toHaveLength(12));
    expect(api.calls.filter((c) => c.path === '/catalog/rows/trending')).toHaveLength(1);

    const track = region.querySelector('ul')!;
    await userEvent.click(screen.getByRole('button', { name: 'More titles in Trending Now' }));
    // Offset 5 of 5 cards per page = one page (100 %).
    expect(track.style.transform).toContain('-100%');
    // The last page is full: 12 cards, 5 per page → offset 7, and no "next" any more.
    await userEvent.click(screen.getByRole('button', { name: 'More titles in Trending Now' }));
    expect(track.style.transform).toContain('-140%');
    expect(screen.queryByRole('button', { name: 'More titles in Trending Now' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Previous titles in Trending Now' }));
    expect(track.style.transform).toContain('-40%');
  });

  it('is one tab stop; arrow keys move between cards and page along', async () => {
    renderApp(<CatalogRow row={makeRow({ items: makeCards(1, 8) })} />, { me: makeMe(), api: new FakeApi() });
    const region = await screen.findByRole('region', { name: 'Trending Now' });
    const links = cardLinks(region);
    expect(links.filter((a) => a.tabIndex === 0)).toHaveLength(1);
    // Focus without opening a preview (no details route needed).
    vi.spyOn(Element.prototype, 'matches').mockReturnValue(false);
    links[0]!.focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(links[1]).toHaveFocus();
    expect(links[1]!.tabIndex).toBe(0);
    expect(links[0]!.tabIndex).toBe(-1);
    await userEvent.keyboard('{End}');
    expect(links[7]).toHaveFocus();
    // Card 8 of 8 with 5 per page → the row shows cards 4–8.
    expect(region.querySelector('ul')!.style.transform).toContain('-60%');
    await userEvent.keyboard('{Home}');
    expect(links[0]).toHaveFocus();
    expect(region.querySelector('ul')!.style.transform).not.toContain('-');
  });

  it('grows a hovered card into a preview with play, My List (optimistic) and more info', async () => {
    const card = makeCard(1, { title: 'Harbor Lights' });
    let inList = false;
    const api = new FakeApi()
      .on('GET', `/titles/${card.id}`, () =>
        makeDetail(card, {
          availableQualities: ['720p', '2160p'],
          userState: { inMyList: inList, rating: null, progress: null },
        }),
      )
      .on('PUT', `/my-list/${card.id}`, () => {
        inList = true;
        return { ok: true };
      })
      .on('GET', '/my-list', () => ({ items: [], nextCursor: null }));
    renderApp(<CatalogRow row={makeRow({ items: [card, ...makeCards(2, 3)] })} />, { me: makeMe(), api });
    const region = await screen.findByRole('region', { name: 'Trending Now' });
    await userEvent.hover(cardLinks(region)[0]!);
    const preview = await screen.findByRole('group', { name: 'Harbor Lights preview' });

    expect(within(preview).getByRole('link', { name: 'Play Harbor Lights' })).toHaveAttribute(
      'href',
      expect.stringMatching(new RegExp(`^/watch/${card.id}`)),
    );
    expect(within(preview).getByRole('link', { name: 'More info about Harbor Lights' })).toHaveAttribute(
      'href',
      `/title/${card.id}`,
    );
    // Quality comes from the prefetched details.
    expect(await within(preview).findByText('4K')).toBeInTheDocument();

    await userEvent.click(within(preview).getByRole('button', { name: 'Add to My List' }));
    expect(within(preview).getByRole('button', { name: 'Remove from My List' })).toBeInTheDocument();
    await waitFor(() =>
      expect(api.calls.some((c) => c.method === 'PUT' && c.path === `/my-list/${card.id}`)).toBe(true),
    );

    await userEvent.unhover(cardLinks(region)[0]!);
    await waitFor(() =>
      expect(screen.queryByRole('group', { name: 'Harbor Lights preview' })).not.toBeInTheDocument(),
    );
  });

  it('rates a title from the preview (thumbs up, then clears it)', async () => {
    const card = makeCard(1, { title: 'Harbor Lights' });
    const api = new FakeApi()
      .on('GET', `/titles/${card.id}`, () => makeDetail(card))
      .on('PUT', `/titles/${card.id}/rating`, () => ({ ok: true }));
    renderApp(<CatalogRow row={makeRow({ items: [card] })} />, { me: makeMe(), api });
    await userEvent.hover(cardLinks(await screen.findByRole('region', { name: 'Trending Now' }))[0]!);
    const preview = await screen.findByRole('group', { name: 'Harbor Lights preview' });
    await userEvent.click(within(preview).getByRole('button', { name: 'Rate this title' }));
    await userEvent.click(within(preview).getByRole('button', { name: 'I like this' }));
    await waitFor(() =>
      expect(api.calls.filter((c) => c.path === `/titles/${card.id}/rating`).map((c) => c.body)).toEqual([
        { rating: 'up' },
      ]),
    );
    const trigger = within(preview).getByRole('button', { name: /your rating: i like this/i });
    await userEvent.click(trigger);
    await userEvent.click(within(preview).getByRole('button', { name: 'I like this' }));
    await waitFor(() =>
      expect(api.calls.filter((c) => c.path === `/titles/${card.id}/rating`).map((c) => c.body)).toEqual([
        { rating: 'up' },
        { rating: null },
      ]),
    );
  });
});

describe('<CatalogRow> on a touch screen', () => {
  beforeEach(() => {
    vi.spyOn(window, 'matchMedia').mockImplementation(mockPointer(false));
  });

  it('swipes natively: every card is a link to its title page, no previews', async () => {
    const api = new FakeApi();
    renderApp(<CatalogRow row={makeRow({ items: makeCards(1, 4) })} />, { me: makeMe(), api });
    const region = await screen.findByRole('region', { name: 'Trending Now' });
    const links = cardLinks(region);
    expect(links.map((a) => a.getAttribute('href'))).toEqual([1, 2, 3, 4].map((n) => `/title/${titleId(n)}`));
    expect(screen.queryByRole('button', { name: /more titles/i })).not.toBeInTheDocument();
    await userEvent.hover(links[0]!);
    await new Promise((r) => setTimeout(r, 600));
    expect(screen.queryByRole('group', { name: /preview/ })).not.toBeInTheDocument();
    expect(api.calls.filter((c) => !c.path.startsWith('/auth/'))).toEqual([]);
  });

  it('removes a title from Continue Watching through the card menu', async () => {
    const watching = makeCard(1, {
      title: 'Harbor Lights',
      continue: {
        episodeId: null,
        episodeLabel: null,
        positionMs: 60_000,
        durationMs: 600_000,
        progress: 0.1,
      },
    });
    let hidden = false;
    const api = new FakeApi()
      .on('GET', '/catalog/home', () => ({
        billboard: null,
        rows: [
          makeRow({
            id: 'continue',
            title: 'Continue Watching for Robin',
            kind: 'continue_watching',
            items: hidden ? [makeCard(2)] : [watching, makeCard(2)],
          }),
        ],
      }))
      .on('DELETE', `/continue-watching/${watching.id}`, () => {
        hidden = true;
        return { ok: true };
      });
    renderApp(<HomeView />, { me: makeMe(), api });
    const region = await screen.findByRole('region', { name: 'Continue Watching for Robin' });
    expect(within(region).getByText('9m left')).toBeInTheDocument();
    await userEvent.click(within(region).getByRole('button', { name: 'More options for Harbor Lights' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Remove from row' }));
    await waitFor(() => expect(within(region).queryByText('Harbor Lights')).not.toBeInTheDocument());
    expect(
      api.calls.some((c) => c.method === 'DELETE' && c.path === `/continue-watching/${watching.id}`),
    ).toBe(true);
  });
});

describe('<MyListView>', () => {
  it('removes a title with undo, and shows the empty state when the list is empty', async () => {
    vi.spyOn(window, 'matchMedia').mockImplementation(mockPointer(false));
    let list = [
      makeCard(1, { title: 'Harbor Lights', userState: { inMyList: true, rating: null, progress: null } }),
    ];
    const api = new FakeApi()
      .on('GET', '/my-list', () => ({ items: list, nextCursor: null }))
      .on('DELETE', `/my-list/${titleId(1)}`, () => {
        list = [];
        return { ok: true };
      })
      .on('PUT', `/my-list/${titleId(1)}`, () => ({ ok: true }));
    renderApp(<MyListView />, { me: makeMe(), api });
    await userEvent.click(await screen.findByRole('button', { name: 'Remove Harbor Lights from My List' }));
    expect(await screen.findByText('Your list is empty')).toBeInTheDocument();
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() =>
      expect(api.calls.some((c) => c.method === 'PUT' && c.path === `/my-list/${titleId(1)}`)).toBe(true),
    );
  });
});

describe('watchHref', () => {
  it('builds the shared player URL', () => {
    expect(watchHref('t1')).toBe('/watch/t1');
    expect(watchHref('t1', { episodeId: 'e2', positionMs: 61_500, from: '/title/t1?season=2' })).toBe(
      '/watch/t1?episode=e2&t=61&from=%2Ftitle%2Ft1%3Fseason%3D2',
    );
    expect(watchHref('t1', { positionMs: 90_000, startOver: true })).toBe('/watch/t1?t=0');
    // `from` must stay on this site.
    expect(watchHref('t1', { from: '//evil.example' })).toBe('/watch/t1');
  });
});
