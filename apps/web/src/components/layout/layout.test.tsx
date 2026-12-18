import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { systemInfo } from '../../../test/access-fixtures';
import { FakeApi } from '../../../test/fake-api';
import { IDS, kidsProfile, lockedProfile, makeMe, makeProfile, makeTokens } from '../../../test/fixtures';
import { navigation, setLocation } from '../../../test/navigation';
import { renderApp } from '../../../test/render';
import { AdminShell } from './admin-shell';
import { MarketingFooter } from './marketing-footer';
import { MarketingHeader } from './marketing-header';
import { WatchHeader } from './watch-header';

const openLink = () => screen.findByRole('link', { name: 'Open Vyntrix' });

describe('<MarketingHeader>', () => {
  it('offers sign-in and sign-up to visitors while anyone may sign up', async () => {
    renderApp(<MarketingHeader />, { api: new FakeApi().on('GET', '/system/info', () => systemInfo()) });
    expect(await screen.findByRole('link', { name: 'Get started' })).toHaveAttribute('href', '/signup');
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login');
  });

  it('offers only sign-in while sign-ups are closed (people join with invite links)', async () => {
    const api = new FakeApi().on('GET', '/system/info', () => systemInfo({ registrationOpen: false }));
    renderApp(<MarketingHeader />, { api });
    expect(await screen.findByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login');
    await waitFor(() => expect(api.calls.some((c) => c.path === '/system/info')).toBe(true));
    expect(screen.queryByRole('link', { name: 'Get started' })).not.toBeInTheDocument();
  });

  it('opens the no-access page for an account without access (not the profile picker)', async () => {
    renderApp(<MarketingHeader />, { me: makeMe({ profile: null, entitlements: { active: false } }) });
    expect(await openLink()).toHaveAttribute('href', '/no-access?notice=access_required');
  });

  it('opens "Who’s watching?" for an account with access but without a profile, else the profile’s home', async () => {
    const { unmount } = renderApp(<MarketingHeader />, { me: makeMe({ profile: null }) });
    expect(await openLink()).toHaveAttribute('href', '/profiles');
    unmount();
    renderApp(<MarketingHeader />, { me: makeMe({ profile: kidsProfile() }) });
    expect(await openLink()).toHaveAttribute('href', '/kids');
  });

  it('signs out from the account menu and goes home', async () => {
    setLocation('/help');
    const { session } = renderApp(<MarketingHeader />, { me: makeMe() });
    await userEvent.click(await screen.findByRole('button', { name: /account menu/i }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Sign out' }));
    expect(navigation.router.replace).toHaveBeenCalledWith('/');
    expect(session.getSnapshot()).toEqual({ status: 'signedOut', reason: 'signed_out' });
  });
});

describe('<WatchHeader>', () => {
  const api = () => new FakeApi().on('GET', '/profiles', () => [makeProfile(), kidsProfile()]);

  it('shows the full navigation with the current page marked', async () => {
    setLocation('/browse/movies');
    renderApp(<WatchHeader />, { me: makeMe(), api: api() });
    const nav = await screen.findByRole('navigation', { name: 'Main' });
    expect(
      within(nav)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['Home', 'Shows', 'Movies', 'New & Popular', 'My List']);
    expect(within(nav).getByRole('link', { name: 'Movies' })).toHaveAttribute('aria-current', 'page');
    expect(within(nav).getByRole('link', { name: 'Home' })).not.toHaveAttribute('aria-current');
    expect(screen.getByRole('link', { name: 'Search' })).toHaveAttribute('href', '/search');
  });

  it('gives kids profiles a simplified navigation and a way out', async () => {
    setLocation('/kids');
    renderApp(<WatchHeader />, { me: makeMe({ profile: kidsProfile() }), api: api() });
    const nav = await screen.findByRole('navigation', { name: 'Main' });
    expect(
      within(nav)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['Home', 'My List']);
    expect(screen.getByRole('link', { name: /exit kids/i })).toHaveAttribute('href', '/profiles');
    await userEvent.click(screen.getByRole('button', { name: /profile menu/i }));
    expect(screen.queryByRole('menuitem', { name: /admin dashboard/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: /manage profiles/i })).not.toBeInTheDocument();
  });

  it('switches profiles from the menu (locked ones through the PIN prompt)', async () => {
    setLocation('/browse');
    const profiles = [makeProfile(), lockedProfile(), kidsProfile()];
    const fake = new FakeApi()
      .on('GET', '/profiles', () => profiles)
      .on('POST', '/auth/profile', () => {
        setMe(makeMe({ profile: kidsProfile() }));
        return makeTokens(makeMe({ profile: kidsProfile() }));
      });
    const { setMe } = renderApp(<WatchHeader />, { me: makeMe(), api: fake });
    await userEvent.click(await screen.findByRole('button', { name: /profile menu/i }));
    await userEvent.click(await screen.findByRole('menuitem', { name: /quinn/i }));
    expect(navigation.router.push).toHaveBeenCalledWith(`/profiles?select=${IDS.locked}`);
    expect(fake.calls.some((c) => c.path === '/auth/profile')).toBe(false);

    await userEvent.click(screen.getByRole('button', { name: /profile menu/i }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Pip' }));
    await waitFor(() => expect(navigation.router.push).toHaveBeenCalledWith('/kids'));
    expect(fake.calls.find((c) => c.path === '/auth/profile')?.body).toEqual({ profileId: IDS.kids });
  });

  it('goes nowhere when a sign-out comes while the switch is on its way (the PIN page would pick it again)', async () => {
    setLocation('/browse');
    let release = () => undefined as void;
    const answered = new Promise<void>((resolve) => (release = resolve));
    const fake = new FakeApi()
      .on('GET', '/profiles', () => [makeProfile(), kidsProfile()])
      .on('POST', '/auth/profile', async () => {
        await answered;
        return makeTokens(makeMe({ profile: kidsProfile() }));
      });
    const { session, queryClient } = renderApp(<WatchHeader />, { me: makeMe(), api: fake });
    await userEvent.click(await screen.findByRole('button', { name: /profile menu/i }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Pip' }));
    await waitFor(() => expect(fake.calls.some((c) => c.path === '/auth/profile')).toBe(true));
    await act(() => session.signOut()); // e.g. in another tab
    release();
    // The selection resolves `superseded`: the sign-out decides what is shown.
    await waitFor(() => expect(queryClient.isMutating()).toBe(0));
    expect(navigation.router.push).not.toHaveBeenCalled();
    expect(session.getSnapshot()).toEqual({ status: 'signedOut', reason: 'signed_out' });
  });

  it('offers the admin dashboard to staff', async () => {
    setLocation('/browse');
    renderApp(<WatchHeader />, { me: makeMe({ role: 'admin' }), api: api() });
    await userEvent.click(await screen.findByRole('button', { name: /profile menu/i }));
    expect(await screen.findByRole('menuitem', { name: /admin dashboard/i })).toHaveAttribute(
      'href',
      '/admin',
    );
  });
});

describe('<AdminShell>', () => {
  it('shows the server name, marks the current section and links back to the app at every width', async () => {
    setLocation('/admin/users/abc');
    const api = new FakeApi().on('GET', '/system/info', () => ({
      name: 'Hilltop Cinema',
      version: '0.1.0',
      setupRequired: false,
      registrationOpen: true,
      metadata: { tmdb: false, tvdb: false },
      publicUrl: 'http://localhost:3000',
      activationUrl: 'http://localhost:3000/activate',
    }));
    renderApp(
      <AdminShell>
        <p>Members</p>
      </AdminShell>,
      { me: makeMe({ role: 'owner' }), api },
    );
    expect(await screen.findByText('Hilltop Cinema')).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'Admin' });
    expect(within(nav).getByRole('link', { name: 'Users' })).toHaveAttribute('aria-current', 'page');
    expect(within(nav).getByRole('link', { name: 'Dashboard' })).not.toHaveAttribute('aria-current');
    // The topbar link is the only way back on phones (the sidebar is a sheet there): never display-hidden.
    const back = within(screen.getByRole('banner')).getByRole('link', { name: 'Back to app' });
    expect(back).toHaveAttribute('href', '/browse');
    expect(back).not.toHaveClass('hidden');
    expect(screen.getByRole('main')).toHaveTextContent('Members');
  });
});

describe('<MarketingFooter>', () => {
  it('carries the metadata providers’ required attribution with links, plus legal and help links', () => {
    renderApp(<MarketingFooter />);
    const footer = screen.getByRole('contentinfo');
    expect(footer).toHaveTextContent(
      'This product uses the TMDB API but is not endorsed or certified by TMDB.',
    );
    expect(within(footer).getByRole('link', { name: 'TMDB' })).toHaveAttribute(
      'href',
      'https://www.themoviedb.org/',
    );
    const tvdb = within(footer).getByRole('link', { name: 'TheTVDB' });
    expect(tvdb).toHaveAttribute('href', 'https://thetvdb.com/');
    expect(tvdb).toHaveAttribute('rel', expect.stringContaining('noopener'));
    expect(within(footer).getByRole('link', { name: 'Terms of use' })).toHaveAttribute(
      'href',
      '/legal/terms',
    );
    expect(within(footer).getByRole('link', { name: 'Privacy' })).toHaveAttribute('href', '/legal/privacy');
    expect(within(footer).getByRole('link', { name: 'Help centre' })).toHaveAttribute('href', '/help');
  });
});
