import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { FakeApi } from '../../../test/fake-api';
import { kidsProfile, makeMe, makeProfile } from '../../../test/fixtures';
import { setLocation } from '../../../test/navigation';
import { renderApp } from '../../../test/render';
import { WatchBottomNav, WatchHeader } from './watch-header';

const api = () => new FakeApi().on('GET', '/profiles', () => [makeProfile(), kidsProfile()]);

describe('<WatchBottomNav>', () => {
  it('gives phones Home, New & Popular, Search and My List, marking the current tab', async () => {
    setLocation('/browse/movies');
    renderApp(<WatchBottomNav />, { me: makeMe(), api: api() });
    const nav = await screen.findByRole('navigation', { name: 'Quick navigation' });
    const links = within(nav).getAllByRole('link');
    expect(links.map((l) => [l.textContent, l.getAttribute('href')])).toEqual([
      ['Home', '/browse'],
      ['New & Popular', '/browse/new'],
      ['Search', '/search'],
      ['My List', '/my-list'],
    ]);
    // Shows and Movies belong to Home.
    expect(within(nav).getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page');
  });

  it('keeps kids profiles to Home, Search and My List', async () => {
    setLocation('/kids');
    renderApp(<WatchBottomNav />, { me: makeMe({ profile: kidsProfile() }), api: api() });
    const nav = await screen.findByRole('navigation', { name: 'Quick navigation' });
    expect(
      within(nav)
        .getAllByRole('link')
        .map((l) => l.getAttribute('href')),
    ).toEqual(['/kids', '/search', '/my-list']);
    expect(within(nav).getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page');
  });
});

describe('<WatchHeader> on the Kids home', () => {
  it('switches to dark ink over the bright page, and back to the night header elsewhere', async () => {
    setLocation('/kids');
    const { unmount } = renderApp(<WatchHeader />, { me: makeMe({ profile: kidsProfile() }), api: api() });
    const home = await screen.findByRole('link', { name: 'Home', current: 'page' });
    expect(home.className).toContain('text-[#10183a]');
    unmount();

    setLocation('/my-list');
    renderApp(<WatchHeader />, { me: makeMe({ profile: kidsProfile() }), api: api() });
    const list = await screen.findByRole('link', { name: 'My List', current: 'page' });
    expect(list.className).not.toContain('#10183a');
    expect(list.className).toContain('text-fg');
  });
});
