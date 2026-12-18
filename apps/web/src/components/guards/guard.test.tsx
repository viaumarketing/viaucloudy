import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useAdminStats } from '@vyntrix/app-core';
import type { Me } from '@vyntrix/contracts';
import { describe, expect, it } from 'vitest';
import { FakeApi, Reply } from '../../../test/fake-api';
import { kidsProfile, makeMe, teenProfile } from '../../../test/fixtures';
import { navigation, setLocation } from '../../../test/navigation';
import { renderApp } from '../../../test/render';
import { Guard, GuestOnly } from './guard';

const Secret = () => <p>Members area</p>;

describe('<Guard>', () => {
  it('redirects signed-out visitors to login, keeping the full path as next', async () => {
    setLocation('/title/42?tab=episodes');
    renderApp(
      <Guard require="watch">
        <Secret />
      </Guard>,
    );
    expect(screen.getByRole('status')).toHaveTextContent('Loading');
    await waitFor(() =>
      expect(navigation.router.replace).toHaveBeenCalledWith(
        '/login?next=%2Ftitle%2F42%3Ftab%3Depisodes&notice=signin_required',
      ),
    );
    expect(screen.queryByText('Members area')).not.toBeInTheDocument();
  });

  it('sends accounts without access to /no-access with a notice', async () => {
    setLocation('/browse');
    renderApp(
      <Guard require="watch">
        <Secret />
      </Guard>,
      { me: makeMe({ profile: null, entitlements: { active: false } }) },
    );
    await waitFor(() =>
      expect(navigation.router.replace).toHaveBeenCalledWith(
        '/no-access?notice=access_required&next=%2Fbrowse',
      ),
    );
  });

  it('asks accounts with access to pick a profile first', async () => {
    setLocation('/my-list');
    renderApp(
      <Guard require="watch">
        <Secret />
      </Guard>,
      { me: makeMe({ profile: null }) },
    );
    await waitFor(() => expect(navigation.router.replace).toHaveBeenCalledWith('/profiles?next=%2Fmy-list'));
  });

  it('renders the page for an entitled member with a profile', async () => {
    setLocation('/browse');
    renderApp(
      <Guard require="watch">
        <Secret />
      </Guard>,
      { me: makeMe() },
    );
    expect(await screen.findByText('Members area')).toBeInTheDocument();
    expect(navigation.router.replace).not.toHaveBeenCalled();
  });

  it('sends kids profiles to the kids home', async () => {
    setLocation('/browse');
    renderApp(
      <Guard require="watch">
        <Secret />
      </Guard>,
      { me: makeMe({ profile: kidsProfile() }) },
    );
    await waitFor(() => expect(navigation.router.replace).toHaveBeenCalledWith('/kids'));
  });

  it('shows members a friendly "admins only" page instead of the dashboard', async () => {
    setLocation('/admin');
    renderApp(
      <Guard require="staff">
        <p>Dashboard</p>
      </Guard>,
      { me: makeMe() },
    );
    // A full-page notice is the page's h1.
    expect(await screen.findByRole('heading', { level: 1, name: 'Admins only' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to Vyntrix' })).toHaveAttribute('href', '/browse');
    expect(screen.queryByText('Dashboard')).not.toBeInTheDocument();
  });

  it('lets the owner into the admin dashboard without a profile', async () => {
    setLocation('/admin');
    renderApp(
      <Guard require="staff">
        <p>Dashboard</p>
      </Guard>,
      { me: makeMe({ role: 'owner', profile: null }) },
    );
    expect(await screen.findByText('Dashboard')).toBeInTheDocument();
  });

  it('offers a retry when the server cannot be reached during restore', async () => {
    setLocation('/account');
    let calls = 0;
    // The first restore fails with a 503 (server down); the retry succeeds.
    const api = new FakeApi()
      .on('POST', '/auth/refresh', () => {
        calls += 1;
        if (calls === 1) throw Reply.error(503, 'internal_error');
        return { accessToken: 't', expiresIn: 900, user: makeMe().user, profileId: null };
      })
      .on('GET', '/auth/me', () => makeMe());
    renderApp(
      <Guard require="account">
        <Secret />
      </Guard>,
      { api },
    );
    expect(await screen.findByRole('heading', { name: 'Can’t reach the server' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(await screen.findByText('Members area')).toBeInTheDocument();
  });

  it('asks to sign in on a protected page opened after signing out', async () => {
    setLocation('/help');
    const { session, rerender } = renderApp(<p>Help</p>, { me: makeMe() });
    await waitFor(() => expect(session.getSnapshot().status).toBe('signedIn'));
    await act(() => session.signOut());
    // e.g. the footer's "Your account" link, clicked on the home page after signing out
    setLocation('/account');
    rerender(
      <Guard require="account">
        <Secret />
      </Guard>,
    );
    await waitFor(() =>
      expect(navigation.router.replace).toHaveBeenCalledWith('/login?next=%2Faccount&notice=signin_required'),
    );
    expect(navigation.router.replace).not.toHaveBeenCalledWith('/');
  });

  it('keeps a single <main> landmark when embedded in a storefront page', async () => {
    setLocation('/account');
    const api = new FakeApi().on('POST', '/auth/refresh', () => {
      throw Reply.error(503, 'internal_error');
    });
    const { container } = renderApp(
      <main id="main">
        <Guard require="account" embedded>
          <Secret />
        </Guard>
      </main>,
      { api },
    );
    expect(await screen.findByRole('heading', { name: 'Can’t reach the server' })).toBeInTheDocument();
    expect(container.querySelectorAll('main')).toHaveLength(1);
  });

  it('makes an embedded notice that replaces the whole page (account area) its h1', async () => {
    setLocation('/account');
    const api = new FakeApi().on('POST', '/auth/refresh', () => {
      throw Reply.error(503, 'internal_error');
    });
    renderApp(
      <main id="main">
        <Guard require="account" embedded>
          <h1>Account</h1>
        </Guard>
      </main>,
      { api },
    );
    expect(await screen.findByRole('heading', { level: 1, name: 'Can’t reach the server' })).toBeInTheDocument();
  });

  it('keeps the notice a section when the page has its own h1 (/activate)', async () => {
    setLocation('/activate');
    const api = new FakeApi().on('POST', '/auth/refresh', () => {
      throw Reply.error(503, 'internal_error');
    });
    renderApp(
      <main id="main">
        <h1>Sign in on your TV</h1>
        <Guard require="account" embedded headingLevel={2}>
          <Secret />
        </Guard>
      </main>,
      { api },
    );
    expect(await screen.findByRole('heading', { level: 2, name: 'Can’t reach the server' })).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });

  it('shows a kids profile of a staff account the grown-up notice as the page heading', async () => {
    setLocation('/admin');
    renderApp(
      <Guard require="staff">
        <p>Dashboard</p>
      </Guard>,
      { me: makeMe({ role: 'owner', profile: kidsProfile() }) },
    );
    expect(await screen.findByRole('heading', { level: 1, name: 'Switch to a grown-up profile' })).toBeInTheDocument();
    expect(screen.getByText(/not available on a kids or teen profile/)).toBeInTheDocument();
    // Back to the dashboard once a grown-up profile is picked.
    expect(screen.getByRole('link', { name: 'Switch profile' })).toHaveAttribute('href', '/profiles?next=%2Fadmin');
  });

  describe('when the admin API refuses the profile itself (403 restricted_profile)', () => {
    /** A dashboard card that loads the stats like the real admin home page. */
    function StatsCard() {
      const stats = useAdminStats();
      if (stats.isError) return <p>Stats failed</p>;
      return <p>{stats.data ? `Users: ${stats.data.users.total}` : 'Loading stats'}</p>;
    }
    const restricted = () =>
      new Reply(403, {
        error: {
          code: 'forbidden',
          message: 'The admin dashboard is not available on a restricted profile. Switch to another profile first.',
          details: { reason: 'restricted_profile' },
        },
      });

    it('a PIN set on this profile elsewhere: re-reads the session and carries on without a profile', async () => {
      setLocation('/admin');
      // The page sees a grown-up profile; the server dropped it from this session when the PIN was set.
      let serverProfileDropped = false;
      let setServerMe: (me: Me | null) => void = () => undefined;
      const api = new FakeApi().on('GET', '/admin/stats', () => {
        if (!serverProfileDropped) {
          serverProfileDropped = true;
          setServerMe(makeMe({ role: 'owner', profile: null })); // what refresh and /auth/me answer from now on
          throw restricted();
        }
        return { users: { total: 7 } };
      });
      const app = renderApp(
        <Guard require="staff">
          <StatsCard />
        </Guard>,
        { me: makeMe({ role: 'owner' }), api },
      );
      setServerMe = app.setMe;
      expect(await screen.findByText('Users: 7')).toBeInTheDocument();
      expect(app.session.getSnapshot()).toMatchObject({ status: 'signedIn', me: { profile: null } });
      expect(app.api.calls.filter((c) => c.path === '/auth/refresh').length).toBeGreaterThanOrEqual(2); // bootstrap + re-read
      expect(screen.queryByRole('heading', { name: 'Switch to a grown-up profile' })).not.toBeInTheDocument();
    });

    it('a profile made a teen profile elsewhere: the usual kids / teen notice', async () => {
      setLocation('/admin');
      let setServerMe: (me: Me | null) => void = () => undefined;
      const api = new FakeApi().on('GET', '/admin/stats', () => {
        setServerMe(makeMe({ role: 'owner', profile: teenProfile() }));
        throw restricted();
      });
      const app = renderApp(
        <Guard require="staff">
          <StatsCard />
        </Guard>,
        { me: makeMe({ role: 'owner' }), api },
      );
      setServerMe = app.setMe;
      expect(await screen.findByRole('heading', { level: 1, name: 'Switch to a grown-up profile' })).toBeInTheDocument();
      expect(screen.getByText(/not available on a kids or teen profile/)).toBeInTheDocument();
    });

    it('still refused after re-reading the session: the switch-profile notice, without looping', async () => {
      setLocation('/admin/users?q=a');
      let refusals = 0;
      const api = new FakeApi().on('GET', '/admin/stats', () => {
        refusals += 1;
        throw restricted();
      });
      const app = renderApp(
        <Guard require="staff">
          <StatsCard />
        </Guard>,
        { me: makeMe({ role: 'owner' }), api },
      );
      expect(await screen.findByRole('heading', { level: 1, name: 'Switch to a grown-up profile' })).toBeInTheDocument();
      expect(screen.getByText(/locked or restricted on another device/)).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Switch profile' })).toHaveAttribute(
        'href',
        '/profiles?next=%2Fadmin%2Fusers%3Fq%3Da',
      );
      expect(screen.queryByText('Stats failed')).not.toBeInTheDocument();
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(refusals).toBeLessThanOrEqual(2);
      expect(app.api.calls.filter((c) => c.path === '/auth/refresh').length).toBeLessThanOrEqual(2);
    });

    it('lets the dashboard back in once another profile is selected', async () => {
      setLocation('/admin');
      let refuse = true;
      const api = new FakeApi().on('GET', '/admin/stats', () => {
        if (refuse) throw restricted();
        return { users: { total: 7 } };
      });
      const { session } = renderApp(
        <Guard require="staff">
          <StatsCard />
        </Guard>,
        { me: makeMe({ role: 'owner' }), api },
      );
      await screen.findByRole('heading', { name: 'Switch to a grown-up profile' });
      refuse = false;
      act(() => session.patchMe((me) => ({ ...me, profile: null })));
      expect(await screen.findByText('Users: 7')).toBeInTheDocument();
    });

    it('keeps other refusals as they are (no switch-profile notice for a plain 403)', async () => {
      setLocation('/admin');
      const api = new FakeApi().on('GET', '/admin/stats', () => {
        throw Reply.error(403, 'forbidden', 'Admin access required');
      });
      renderApp(
        <Guard require="staff">
          <StatsCard />
        </Guard>,
        { me: makeMe({ role: 'owner' }), api },
      );
      expect(await screen.findByText('Stats failed')).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: 'Switch to a grown-up profile' })).not.toBeInTheDocument();
    });
  });

  it('gives a stand-alone status screen its own <main>', async () => {
    setLocation('/admin');
    renderApp(
      <Guard require="staff">
        <p>Dashboard</p>
      </Guard>,
      { me: makeMe() },
    );
    expect(await screen.findByRole('heading', { name: 'Admins only' })).toBeInTheDocument();
    expect(screen.getByRole('main')).toHaveAttribute('id', 'main');
  });

  it('goes home (not to login) right after signing out', async () => {
    setLocation('/browse');
    const { session } = renderApp(
      <Guard require="watch">
        <Secret />
      </Guard>,
      { me: makeMe() },
    );
    await screen.findByText('Members area');
    await session.signOut();
    await waitFor(() => expect(navigation.router.replace).toHaveBeenLastCalledWith('/'));
  });
});

describe('<GuestOnly>', () => {
  it('shows the form to signed-out visitors', async () => {
    renderApp(
      <GuestOnly next="/my-list">
        <p>Sign-in form</p>
      </GuestOnly>,
    );
    expect(await screen.findByText('Sign-in form')).toBeInTheDocument();
  });

  it('does not welcome an existing member who opens the sign-up page', async () => {
    renderApp(
      <GuestOnly next={null} welcome>
        <p>Sign-up form</p>
      </GuestOnly>,
      { me: makeMe({ profile: null, entitlements: { active: false } }) },
    );
    await waitFor(() =>
      expect(navigation.router.replace).toHaveBeenCalledWith('/no-access?notice=access_required'),
    );
    expect(navigation.router.replace).not.toHaveBeenCalledWith('/no-access?notice=welcome');
  });

  it('moves signed-in users on to their destination', async () => {
    renderApp(
      <GuestOnly next="/my-list">
        <p>Sign-in form</p>
      </GuestOnly>,
      { me: makeMe({ profile: null }) },
    );
    await waitFor(() => expect(navigation.router.replace).toHaveBeenCalledWith('/profiles?next=%2Fmy-list'));
    expect(screen.queryByText('Sign-in form')).not.toBeInTheDocument();
  });
});
