import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeApi, Reply } from '../../../test/fake-api';
import { makeMe, makeProfile } from '../../../test/fixtures';
import { setLocation } from '../../../test/navigation';
import { renderApp } from '../../../test/render';
import { makeCard, makeCards, makeDetail, makeRow, mockPointer, titleId } from './catalog.fixtures';
import { CatalogRow } from './catalog-row';
import { GenreView } from './genre-view';
import { MyListView } from './my-list-view';
import { PersonView } from './person-view';
import { TitleModal } from './title-modal';
import { TitleView } from './title-view';

// Regression tests for bugs found while verifying the browse experience on a live stack.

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

const detailsFor = (api: FakeApi, ids: number[]) => {
  for (const n of ids) api.on('GET', `/titles/${titleId(n)}`, () => makeDetail(makeCard(n)));
  return api;
};

/** Focus moved by a keyboard user: the card links match `:focus-visible` (jsdom does not track it). */
function keyboardFocus() {
  const matches = Element.prototype.matches;
  vi.spyOn(Element.prototype, 'matches').mockImplementation(function (this: Element, selector: string) {
    return selector === ':focus-visible' ? true : matches.call(this, selector);
  });
}

describe('row previews with the keyboard', () => {
  beforeEach(() => {
    vi.spyOn(window, 'matchMedia').mockImplementation(mockPointer(true));
  });

  it('Escape inside a preview closes it for good and returns to the card (it used to reopen at once)', async () => {
    const api = detailsFor(new FakeApi(), [1, 2, 3]);
    renderApp(<CatalogRow row={makeRow({ items: makeCards(1, 3) })} />, { me: makeMe(), api });
    const region = await screen.findByRole('region', { name: 'Trending Now' });
    keyboardFocus();
    cardLinks(region)[0]!.focus();
    const preview = await screen.findByRole('group', { name: 'Test Title 1 preview' });
    within(preview).getByRole('link', { name: 'Play Test Title 1' }).focus();

    await userEvent.keyboard('{Escape}');
    expect(cardLinks(region)[0]).toHaveFocus();
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole('group', { name: /preview/ })).not.toBeInTheDocument();
  });

  it('opens the preview of a card reached with the arrow keys on the next page of the row', async () => {
    const api = detailsFor(new FakeApi(), [1, 2, 3, 4, 5, 6, 7, 8]);
    renderApp(<CatalogRow row={makeRow({ items: makeCards(1, 8) })} />, { me: makeMe(), api });
    const region = await screen.findByRole('region', { name: 'Trending Now' });
    keyboardFocus();
    cardLinks(region)[4]!.focus();
    expect(await screen.findByRole('group', { name: 'Test Title 5 preview' })).toBeInTheDocument();

    // Card 6 is off-screen until the row pages: its preview opens once it is shown.
    await userEvent.keyboard('{ArrowRight}');
    expect(cardLinks(region)[5]).toHaveFocus();
    expect(await screen.findByRole('group', { name: 'Test Title 6 preview' })).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Test Title 5 preview' })).not.toBeInTheDocument();
  });

  it('names the row link "<row>, explore all" (not "<row>Explore all")', async () => {
    renderApp(<CatalogRow row={makeRow({ id: 'genre:drama', title: 'Drama', kind: 'genre' })} />, {
      me: makeMe(),
      api: new FakeApi(),
    });
    expect(await screen.findByRole('region', { name: 'Drama' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Drama, explore all' })).toHaveAttribute(
      'href',
      '/browse/genre/drama',
    );
  });
});

describe('a row whose next page fails to load', () => {
  it.each([
    ['mouse', true],
    ['touch', false],
  ])('stops asking (%s) and offers to try again', async (_label, mouse) => {
    vi.spyOn(window, 'matchMedia').mockImplementation(mockPointer(mouse));
    let fail = true;
    const api = new FakeApi().on('GET', '/catalog/rows/trending', () => {
      if (fail) throw Reply.error(503, 'unavailable', 'Server is restarting');
      return {
        id: 'trending',
        title: 'Trending Now',
        kind: 'standard',
        items: makeCards(20, 2),
        nextCursor: null,
      };
    });
    const rowCalls = () => api.calls.filter((c) => c.path === '/catalog/rows/trending').length;
    if (!mouse) {
      // jsdom has no IntersectionObserver: report the sentinel as visible at once.
      vi.stubGlobal(
        'IntersectionObserver',
        class {
          constructor(private readonly cb: IntersectionObserverCallback) {}
          observe() {
            this.cb([{ isIntersecting: true } as IntersectionObserverEntry], this as never);
          }
          disconnect() {}
        },
      );
    }
    renderApp(
      <CatalogRow row={makeRow({ items: makeCards(1, 6), hasMore: true, nextCursor: 'cursor-1' })} />,
      { me: makeMe(), api },
    );
    const retry = await screen.findByRole('button', { name: /couldn’t load more titles/i });
    await new Promise((r) => setTimeout(r, 100));
    // One request, no loop of retries.
    expect(rowCalls()).toBe(1);

    fail = false;
    await userEvent.click(retry);
    const region = screen.getByRole('region', { name: 'Trending Now' });
    await waitFor(() => expect(cardLinks(region)).toHaveLength(8));
    expect(rowCalls()).toBe(2);
    expect(screen.queryByRole('button', { name: /couldn’t load more titles/i })).not.toBeInTheDocument();
    vi.unstubAllGlobals();
  });
});

describe('grids whose next page fails to load', () => {
  it('My List shows "try again" instead of loading in a loop', async () => {
    vi.spyOn(window, 'matchMedia').mockImplementation(mockPointer(false));
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(private readonly cb: IntersectionObserverCallback) {}
        observe() {
          this.cb([{ isIntersecting: true } as IntersectionObserverEntry], this as never);
        }
        disconnect() {}
      },
    );
    let fail = true;
    const api = new FakeApi().on('GET', '/my-list', ({ url }) => {
      if (!url.searchParams.get('cursor')) return { items: makeCards(1, 3), nextCursor: 'next' };
      if (fail) throw Reply.error(500, 'internal');
      return { items: makeCards(4, 1), nextCursor: null };
    });
    const pageCalls = () => api.calls.filter((c) => c.path === '/my-list').length;
    renderApp(<MyListView />, { me: makeMe(), api });
    expect(await screen.findByRole('heading', { name: 'We couldn’t load more titles' })).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 100));
    expect(pageCalls()).toBe(2);

    fail = false;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('link', { name: /Test Title 4/ })).toBeInTheDocument();
    expect(pageCalls()).toBe(3);
    vi.unstubAllGlobals();
  });
});

describe('links to things that do not exist', () => {
  beforeEach(() => {
    vi.spyOn(window, 'matchMedia').mockImplementation(mockPointer(false));
  });

  it('a malformed title id (400) is "not available", not a failure to retry', async () => {
    const api = new FakeApi().on('GET', '/titles/not-a-uuid', () => {
      throw Reply.error(400, 'validation_failed', 'id must be a UUID');
    });
    renderApp(<TitleView id="not-a-uuid" />, { me: makeMe(), api });
    expect(await screen.findByRole('heading', { name: 'This title isn’t available' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  it('a malformed person id (400) is "not found"', async () => {
    const api = new FakeApi().on('GET', '/people/x', () => {
      throw Reply.error(400, 'validation_failed');
    });
    renderApp(<PersonView id="x" />, { me: makeMe(), api });
    expect(await screen.findByRole('heading', { name: 'We couldn’t find this person' })).toBeInTheDocument();
  });

  it('an unknown genre (404) says so and links home', async () => {
    const api = new FakeApi()
      .on('GET', '/catalog/genres', () => [])
      .on('GET', '/catalog/browse', () => {
        throw Reply.error(404, 'not_found', 'Genre not found');
      });
    setLocation('/browse/genre/nope');
    renderApp(<GenreView slug="nope" type="all" sort="popularity" />, { me: makeMe(), api });
    expect(await screen.findByRole('heading', { name: 'This genre isn’t available' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Genre not found' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Browse titles' })).toHaveAttribute('href', '/browse');
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  it('the genre breadcrumb of a Kids profile leads to the Kids home', async () => {
    const api = new FakeApi()
      .on('GET', '/catalog/genres', () => [])
      .on('GET', '/catalog/browse', () => ({ items: [], nextCursor: null }));
    const kids = makeMe({ profile: makeProfile({ isKids: true, name: 'Kids' }) });
    renderApp(<GenreView slug="family" type="all" sort="popularity" />, { me: kids, api });
    const crumbs = await screen.findByRole('navigation', { name: 'Breadcrumb' });
    expect(within(crumbs).getByRole('link', { name: 'Home' })).toHaveAttribute('href', '/kids');
  });
});

describe('<TitleModal> opened from outside the browse pages', () => {
  it('draws the full title page in the empty page area instead of a dialog over nothing', async () => {
    vi.spyOn(window, 'matchMedia').mockImplementation(mockPointer(false));
    const card = makeCard(1, { title: 'Harbor Lights' });
    const api = new FakeApi()
      .on('GET', `/titles/${card.id}`, () => makeDetail(card))
      .on('GET', `/titles/${card.id}/similar`, () => [])
      .on('GET', '/catalog/genres', () => []);
    setLocation(`/title/${card.id}`);
    // The streaming layout's page area, left empty by Next.js for an intercepted link from the player.
    const main = document.createElement('main');
    main.id = 'main';
    document.body.appendChild(main);
    try {
      renderApp(<TitleModal id={card.id} />, { me: makeMe(), api });
      expect(await screen.findByRole('heading', { level: 1, name: 'Harbor Lights' })).toBeInTheDocument();
      expect(main).toContainElement(screen.getByRole('heading', { level: 1, name: 'Harbor Lights' }));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    } finally {
      main.remove();
    }
  });
});

describe('Kids Top 10', () => {
  it('numbers the big Kids posters (the outlined numerals are not drawn for Kids)', async () => {
    vi.spyOn(window, 'matchMedia').mockImplementation(mockPointer(false));
    const items = makeCards(1, 3).map((item, i) => ({ ...item, rank: i + 1 }));
    renderApp(
      <CatalogRow row={makeRow({ id: 'top10', title: 'Top 10 Today', kind: 'top10', items })} kids />,
      {
        me: makeMe(),
        api: new FakeApi(),
      },
    );
    const region = await screen.findByRole('region', { name: /Top 10 Today/ });
    expect(within(region).getByText('1')).toBeInTheDocument();
    expect(within(region).getByText('3')).toBeInTheDocument();
    expect(cardLinks(region)[1]).toHaveAccessibleName(/Number 2/);
  });
});

describe('<MyListView> with the keyboard', () => {
  it('keeps the focus in the list after removing a title (it used to fall back to the page)', async () => {
    vi.spyOn(window, 'matchMedia').mockImplementation(mockPointer(false));
    let list = makeCards(1, 2, { userState: { inMyList: true, rating: null, progress: null } });
    const api = new FakeApi().on('GET', '/my-list', () => ({ items: list, nextCursor: null }));
    for (const n of [1, 2])
      api.on('DELETE', `/my-list/${titleId(n)}`, () => {
        list = list.filter((item) => item.id !== titleId(n));
        return { ok: true };
      });
    renderApp(<MyListView />, { me: makeMe(), api });
    const first = await screen.findByRole('button', { name: 'Remove Test Title 1 from My List' });
    first.focus();
    await userEvent.keyboard('{Enter}');
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Remove Test Title 2 from My List' })).toHaveFocus(),
    );
    await userEvent.keyboard('{Enter}');
    expect(await screen.findByText('Your list is empty')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('heading', { name: 'My List' })).toHaveFocus());
  });
});

describe('removing a title from Continue Watching', () => {
  it('moves the focus (and the row tab stop) to the card that takes its place', async () => {
    vi.spyOn(window, 'matchMedia').mockImplementation(mockPointer(true));
    const progress = {
      episodeId: null,
      episodeLabel: null,
      positionMs: 60_000,
      durationMs: 600_000,
      progress: 0.1,
    };
    let rowItems = makeCards(1, 3).map((item) => ({ ...item, continue: progress }));
    const api = detailsFor(new FakeApi(), [1, 2, 3])
      .on('GET', '/catalog/home', () => ({
        billboard: null,
        rows: [
          makeRow({ id: 'continue', title: 'Continue Watching', kind: 'continue_watching', items: rowItems }),
        ],
      }))
      .on('DELETE', `/continue-watching/${titleId(1)}`, () => {
        rowItems = rowItems.slice(1);
        return { ok: true };
      });
    const { HomeView } = await import('./home-view');
    renderApp(<HomeView />, { me: makeMe(), api });
    const region = await screen.findByRole('region', { name: 'Continue Watching' });
    keyboardFocus();
    cardLinks(region)[0]!.focus();
    const preview = await screen.findByRole('group', { name: 'Test Title 1 preview' });
    await userEvent.click(within(preview).getByRole('button', { name: 'Remove from Continue Watching' }));

    await waitFor(() => expect(cardLinks(region)).toHaveLength(2));
    const [second] = cardLinks(region);
    expect(second).toHaveAccessibleName(/Test Title 2/);
    expect(second).toHaveFocus();
    expect(second!.tabIndex).toBe(0);
  });
});
