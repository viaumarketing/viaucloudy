import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { FakeApi, Reply } from '../../../test/fake-api';
import { kidsProfile, makeMe } from '../../../test/fixtures';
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

  it('sends accounts without a plan to /plans with a notice', async () => {
    setLocation('/browse');
    renderApp(
      <Guard require="watch">
        <Secret />
      </Guard>,
      { me: makeMe({ profile: null, entitlements: { active: false } }) },
    );
    await waitFor(() =>
      expect(navigation.router.replace).toHaveBeenCalledWith(
        '/plans?notice=subscription_required&next=%2Fbrowse',
      ),
    );
  });

  it('asks subscribers to pick a profile first', async () => {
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
    expect(screen.getByRole('link', { name: 'Back to ViauCloudy' })).toHaveAttribute('href', '/browse');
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
    setLocation('/plans');
    const { session, rerender } = renderApp(<p>Plans</p>, { me: makeMe() });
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
      expect(navigation.router.replace).toHaveBeenCalledWith('/plans?notice=subscription_required'),
    );
    expect(navigation.router.replace).not.toHaveBeenCalledWith('/plans?notice=welcome');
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
