import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SearchResponse } from '@viaucloudy/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeApi } from '../../../test/fake-api';
import { makeMe } from '../../../test/fixtures';
import { navigation, setLocation } from '../../../test/navigation';
import { renderApp } from '../../../test/render';
import { makeCard, mockPointer } from './catalog.fixtures';
import { SearchView } from './search-view';
import { searchHref } from './use-search-query';

const PERSON = '99999999-9999-4999-8999-999999999999';

function searchApi() {
  return new FakeApi()
    .on('GET', '/search', ({ url }): SearchResponse => {
      const q = (url.searchParams.get('q') ?? '').toLowerCase();
      if (q === '')
        return { results: [makeCard(1, { title: 'Popular Pick' })], people: [], suggestions: ['Comedy'] };
      if (q.startsWith('har'))
        return {
          results: [makeCard(2, { title: 'Harbor Lights' })],
          people: [{ id: PERSON, name: 'Harriet Vale', profileImage: null }],
          suggestions: ['Harbor'],
        };
      return { results: [], people: [], suggestions: [] };
    })
    .on('GET', '/catalog/genres', () => [
      { id: '88888888-8888-4888-8888-888888888888', name: 'Comedy', slug: 'comedy' },
    ]);
}

describe('<SearchView>', () => {
  beforeEach(() => {
    vi.spyOn(window, 'matchMedia').mockImplementation(mockPointer(false));
  });

  it('builds /search URLs from trimmed queries', () => {
    expect(searchHref('/search', '  harbor lights ')).toBe('/search?q=harbor%20lights');
    expect(searchHref('/search', '   ')).toBe('/search');
  });

  it('shows popular titles and genre shortcuts before anything is typed', async () => {
    setLocation('/search');
    renderApp(<SearchView />, { me: makeMe(), api: searchApi() });
    expect(await screen.findByRole('heading', { name: /popular on/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /popular pick/i })).toBeInTheDocument();
    // Genre suggestions open the genre page (searching a genre name finds no title).
    expect(await screen.findByRole('link', { name: 'Comedy' })).toHaveAttribute(
      'href',
      '/browse/genre/comedy',
    );
    expect(screen.getByRole('searchbox', { name: /search titles/i })).toHaveFocus();
  });

  it('fills the field from ?q= and searches right away', async () => {
    setLocation('/search?q=harbor');
    const api = searchApi();
    renderApp(<SearchView />, { me: makeMe(), api });
    expect(screen.getByRole('searchbox')).toHaveValue('harbor');
    expect(await screen.findByRole('link', { name: /harbor lights/i })).toHaveAttribute(
      'href',
      `/title/${makeCard(2).id}`,
    );
    const people = screen.getByRole('region', { name: 'People' });
    expect(within(people).getByRole('link', { name: /harriet vale/i })).toHaveAttribute(
      'href',
      `/person/${PERSON}`,
    );
    // The query already matches the URL: nothing is replaced.
    expect(navigation.router.replace).not.toHaveBeenCalled();
    expect(api.calls.filter((c) => c.path === '/search')).toHaveLength(1);
  });

  it('keeps ?q= in sync while typing (replace, debounced) and shows a no-results state', async () => {
    setLocation('/search');
    const api = searchApi();
    renderApp(<SearchView />, { me: makeMe(), api });
    const box = screen.getByRole('searchbox');
    await userEvent.type(box, 'harb');
    await waitFor(() =>
      expect(navigation.router.replace).toHaveBeenCalledWith('/search?q=harb', { scroll: false }),
    );
    // One request for the settled query, not one per keystroke.
    await screen.findByRole('link', { name: /harbor lights/i });
    expect(api.calls.filter((c) => c.path === '/search').map((c) => c.path)).toHaveLength(2);

    await userEvent.clear(box);
    await userEvent.type(box, 'zzz');
    expect(await screen.findByRole('heading', { name: 'No matches for “zzz”' })).toBeInTheDocument();
    await waitFor(() =>
      expect(navigation.router.replace).toHaveBeenLastCalledWith('/search?q=zzz', { scroll: false }),
    );

    await userEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(box).toHaveValue('');
    await waitFor(() =>
      expect(navigation.router.replace).toHaveBeenLastCalledWith('/search', { scroll: false }),
    );
  });

  it('follows ?q= when the URL changes from outside (back / forward, a link)', async () => {
    setLocation('/search?q=harbor');
    const { rerender } = renderApp(<SearchView />, { me: makeMe(), api: searchApi() });
    await screen.findByRole('link', { name: /harbor lights/i });
    setLocation('/search?q=zzz');
    rerender(<SearchView />);
    await waitFor(() => expect(screen.getByRole('searchbox')).toHaveValue('zzz'));
    expect(await screen.findByRole('heading', { name: 'No matches for “zzz”' })).toBeInTheDocument();
    expect(navigation.router.replace).not.toHaveBeenCalled();
  });
});
