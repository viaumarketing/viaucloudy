import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SystemInfo } from '@vyntrix/contracts';
import { describe, expect, it } from 'vitest';
import { makeInvitePreview } from '../../../test/access-fixtures';
import { FakeApi, Reply } from '../../../test/fake-api';
import { makeMe, makeTokens } from '../../../test/fixtures';
import { navigation } from '../../../test/navigation';
import { renderApp } from '../../../test/render';
import { ForgotPasswordForm } from './forgot-password-form';
import { LoginForm } from './login-form';
import { ResetPasswordForm } from './reset-password-form';
import { SetupWizard } from './setup-wizard';
import { SignupForm } from './signup-form';

const systemInfo = (overrides: Partial<SystemInfo> = {}): SystemInfo => ({
  name: 'Cloud Nine',
  version: '0.1.0',
  setupRequired: false,
  registrationOpen: true,
  metadata: { tmdb: false, tvdb: false },
  publicUrl: 'http://localhost:3000',
  activationUrl: 'http://localhost:3000/activate',
  ...overrides,
});

describe('LoginForm', () => {
  it('validates before calling the API', async () => {
    const api = new FakeApi().on('GET', '/system/info', () => systemInfo());
    renderApp(<LoginForm next={null} notice={null} />, { api });
    await userEvent.click(await screen.findByRole('button', { name: 'Sign in' }));
    expect(screen.getByLabelText('Email')).toHaveAccessibleDescription('Enter your email address.');
    expect(screen.getByLabelText('Email')).toHaveFocus();
    expect(api.calls.some((c) => c.path === '/auth/login')).toBe(false);
  });

  it('explains wrong credentials', async () => {
    const api = new FakeApi()
      .on('GET', '/system/info', () => systemInfo())
      .on('POST', '/auth/login', () => {
        throw Reply.error(401, 'invalid_credentials');
      });
    renderApp(<LoginForm next={null} notice={null} />, { api });
    await userEvent.type(await screen.findByLabelText('Email'), 'robin@example.test');
    await userEvent.type(screen.getByLabelText('Password'), 'wrong password');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/do not match an account/i);
  });

  it('signs in with the web device identity and continues to next', async () => {
    const me = makeMe({ profile: null });
    let signedIn = false;
    const api = new FakeApi()
      .on('GET', '/system/info', () => systemInfo())
      .on('POST', '/auth/login', () => {
        signedIn = true;
        return makeTokens(me);
      });
    const { setMe } = renderApp(<LoginForm next="/my-list" notice="session_expired" />, { api });
    expect(await screen.findByText('Your session expired')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Email'), 'Robin@Example.test ');
    await userEvent.type(screen.getByLabelText('Password'), 'correct horse');
    setMe(me);
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(navigation.router.replace).toHaveBeenCalledWith('/profiles?next=%2Fmy-list'));
    expect(signedIn).toBe(true);
    const login = api.calls.find((c) => c.path === '/auth/login');
    expect(login?.body).toMatchObject({
      email: 'Robin@Example.test',
      password: 'correct horse',
      device: { platform: 'web', name: 'Test browser' },
    });
  });
});

describe('SignupForm', () => {
  it('requires accepting the terms and a long enough password', async () => {
    const api = new FakeApi().on('GET', '/system/info', () => systemInfo());
    renderApp(<SignupForm next={null} />, { api });
    await userEvent.type(await screen.findByLabelText(/email/i), 'robin@example.test');
    await userEvent.type(screen.getByLabelText(/^password/i), 'short');
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(screen.getByLabelText(/^password/i)).toHaveAccessibleDescription(/at least 8 characters/i);
    expect(screen.getByText('Please accept the terms to continue.')).toBeInTheDocument();
    expect(api.calls.some((c) => c.path === '/auth/register')).toBe(false);
  });

  it('moves focus to the terms checkbox and ties the message to it', async () => {
    const api = new FakeApi().on('GET', '/system/info', () => systemInfo());
    renderApp(<SignupForm next={null} />, { api });
    await userEvent.type(await screen.findByLabelText(/email/i), 'robin@example.test');
    await userEvent.type(screen.getByLabelText(/^password/i), 'a long passphrase');
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
    const terms = screen.getByRole('checkbox', { name: /i agree/i });
    expect(terms).toHaveFocus();
    expect(terms).toHaveAttribute('aria-invalid', 'true');
    expect(terms).toHaveAccessibleDescription('Please accept the terms to continue.');
  });

  it('registers and sends a new member without access to the no-access page with a welcome', async () => {
    const me = makeMe({ entitlements: { active: false, planName: null } });
    const api = new FakeApi()
      .on('GET', '/system/info', () => systemInfo())
      .on('POST', '/auth/register', () => makeTokens(me));
    const { setMe } = renderApp(<SignupForm next={null} />, { api });
    await userEvent.type(await screen.findByLabelText(/your name/i), 'Robin');
    await userEvent.type(screen.getByLabelText(/email/i), 'robin@example.test');
    await userEvent.type(screen.getByLabelText(/^password/i), 'a long passphrase');
    await userEvent.click(screen.getByRole('checkbox', { name: /i agree/i }));
    setMe(me);
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
    await waitFor(() => expect(navigation.router.replace).toHaveBeenCalledWith('/no-access?notice=welcome'));
    expect(api.calls.find((c) => c.path === '/auth/register')?.body).toMatchObject({
      displayName: 'Robin',
      email: 'robin@example.test',
    });
  });

  it('points to sign-in for a taken email', async () => {
    const api = new FakeApi()
      .on('GET', '/system/info', () => systemInfo())
      .on('POST', '/auth/register', () => {
        throw Reply.error(409, 'conflict');
      });
    renderApp(<SignupForm next={null} />, { api });
    await userEvent.type(await screen.findByLabelText(/email/i), 'robin@example.test');
    await userEvent.type(screen.getByLabelText(/^password/i), 'a long passphrase');
    await userEvent.click(screen.getByRole('checkbox', { name: /i agree/i }));
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText(/already exists/i)).toBeInTheDocument();
  });

  it('says so when the server does not accept sign-ups, and asks for an invite link', async () => {
    const api = new FakeApi().on('GET', '/system/info', () => systemInfo({ registrationOpen: false }));
    renderApp(<SignupForm next={null} />, { api });
    expect(await screen.findByRole('heading', { name: 'Sign-ups are closed' })).toBeInTheDocument();
    expect(screen.getByText(/ask the server owner for an invite link/i)).toBeInTheDocument();
  });

  async function fillAndSubmit() {
    await userEvent.type(await screen.findByLabelText(/email/i), 'robin@example.test');
    await userEvent.type(screen.getByLabelText(/^password/i), 'a long passphrase');
    await userEvent.click(screen.getByRole('checkbox', { name: /i agree/i }));
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
  }

  it('signs up with an invite link while sign-ups are closed, then goes to the profiles', async () => {
    const me = makeMe({ profile: null });
    const api = new FakeApi()
      .on('GET', '/system/info', () => systemInfo({ registrationOpen: false }))
      .on('GET', '/invites/abcdefgh1234', () => makeInvitePreview({ planName: 'Family', accessDays: 30 }))
      .on('POST', '/auth/register', () => makeTokens(me));
    const { setMe } = renderApp(<SignupForm next={null} inviteCode="abcdefgh1234" />, { api });
    expect(await screen.findByText('Invite: Family access')).toBeInTheDocument();
    expect(screen.getByText(/access for 30 days/)).toBeInTheDocument();
    setMe(me);
    await fillAndSubmit();
    expect(api.calls.find((c) => c.path === '/auth/register')?.body).toMatchObject({
      email: 'robin@example.test',
      inviteCode: 'abcdefgh1234',
    });
    await waitFor(() => expect(navigation.router.replace).toHaveBeenCalledWith('/profiles'));
  });

  it('explains an invite link that no longer works (sign-ups closed)', async () => {
    const api = new FakeApi()
      .on('GET', '/system/info', () => systemInfo({ registrationOpen: false }))
      .on('GET', '/invites/abcdefgh1234', () => {
        throw Reply.error(404, 'invite_invalid');
      });
    renderApp(<SignupForm next={null} inviteCode="abcdefgh1234" />, { api });
    expect(await screen.findByRole('heading', { name: 'This invite link doesn’t work' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create account' })).not.toBeInTheDocument();
  });

  it('lets people sign up without the dead invite while sign-ups are open', async () => {
    const api = new FakeApi()
      .on('GET', '/system/info', () => systemInfo())
      .on('GET', '/invites/abcdefgh1234', () => makeInvitePreview())
      .on('POST', '/auth/register', () => {
        throw Reply.error(404, 'invite_invalid');
      });
    renderApp(<SignupForm next={null} inviteCode="abcdefgh1234" />, { api });
    await fillAndSubmit();
    expect(await screen.findByText(/You can still create an account/)).toBeInTheDocument();
    // The next try goes without the code.
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
    await waitFor(() => expect(api.calls.filter((c) => c.path === '/auth/register')).toHaveLength(2));
    expect(api.calls.filter((c) => c.path === '/auth/register')[1]?.body).not.toHaveProperty('inviteCode');
  });
});

describe('SetupWizard', () => {
  async function createOwner(role: 'owner' | 'user') {
    const me = makeMe({ role, profile: null });
    let setupRequired = true;
    const api = new FakeApi()
      .on('GET', '/system/info', () => systemInfo({ setupRequired }))
      .on('POST', '/auth/register', () => {
        setupRequired = false;
        return makeTokens(me);
      });
    const { setMe } = renderApp(<SetupWizard />, { api });
    await userEvent.click(await screen.findByRole('button', { name: 'Create the owner account' }));
    await userEvent.type(screen.getByLabelText(/your name/i), 'Avery');
    await userEvent.type(screen.getByLabelText(/^email/i), 'avery@example.test');
    await userEvent.type(screen.getByLabelText(/^password/i), 'a long passphrase');
    await userEvent.type(screen.getByLabelText(/confirm password/i), 'a long passphrase');
    setMe(me);
    await userEvent.click(screen.getByRole('button', { name: 'Create owner account' }));
  }

  it('registers the owner and shows the next steps', async () => {
    await createOwner('owner');
    const title = await screen.findByRole('heading', { name: /you’re the owner/i });
    // The submit button is gone: focus lands on the new step, not on <body>.
    expect(title).toHaveFocus();
    expect(screen.getByRole('link', { name: /add your media libraries/i })).toHaveAttribute(
      'href',
      '/admin/libraries',
    );
  });

  it('keeps keyboard focus in the wizard when moving between steps', async () => {
    const api = new FakeApi().on('GET', '/system/info', () => systemInfo({ setupRequired: true }));
    renderApp(<SetupWizard />, { api });
    await userEvent.click(await screen.findByRole('button', { name: 'Create the owner account' }));
    expect(screen.getByLabelText(/your name/i)).toHaveFocus();
    await userEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('heading', { name: /let’s set up your media server/i })).toHaveFocus();
  });

  it('does not claim ownership when someone else finished the setup first', async () => {
    await createOwner('user');
    expect(
      await screen.findByRole('heading', { name: 'This server was just set up by someone else' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /you’re the owner/i })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Continue' })).toHaveAttribute('href', '/profiles');
  });
});

describe('ForgotPasswordForm', () => {
  it('checks the email first, then confirms without revealing whether an account exists', async () => {
    const api = new FakeApi().on('POST', '/auth/password/forgot', () => ({ ok: true }));
    renderApp(<ForgotPasswordForm />, { api });
    const email = screen.getByLabelText('Email');
    await userEvent.type(email, 'robin@');
    await userEvent.click(screen.getByRole('button', { name: 'Send reset link' }));
    expect(email).toHaveFocus();
    expect(email).toHaveAccessibleDescription(/valid email address/i);
    expect(api.calls.some((c) => c.path === '/auth/password/forgot')).toBe(false);

    await userEvent.type(email, 'example.test ');
    await userEvent.click(screen.getByRole('button', { name: 'Send reset link' }));
    expect(await screen.findByRole('heading', { name: 'Check your email' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(/if an account exists for robin@example\.test/i);
    expect(api.calls.find((c) => c.path === '/auth/password/forgot')?.body).toEqual({
      email: 'robin@example.test',
    });
  });

  it('explains the rate limit', async () => {
    const api = new FakeApi().on('POST', '/auth/password/forgot', () => {
      throw Reply.error(429, 'rate_limited');
    });
    renderApp(<ForgotPasswordForm />, { api });
    await userEvent.type(screen.getByLabelText('Email'), 'robin@example.test');
    await userEvent.click(screen.getByRole('button', { name: 'Send reset link' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/too many requests/i);
  });
});

describe('ResetPasswordForm', () => {
  it('rejects a missing token up front', () => {
    renderApp(<ResetPasswordForm token={null} />);
    expect(screen.getByRole('heading', { name: 'This reset link does not work' })).toBeInTheDocument();
  });

  it('sets the new password', async () => {
    const api = new FakeApi().on('POST', '/auth/password/reset', () => ({ ok: true }));
    renderApp(<ResetPasswordForm token="abc123" />, { api });
    await userEvent.type(screen.getByLabelText('New password'), 'a brand new phrase');
    await userEvent.type(screen.getByLabelText('Confirm new password'), 'a brand new phrase');
    await userEvent.click(screen.getByRole('button', { name: 'Save new password' }));
    expect(await screen.findByRole('heading', { name: 'Password changed' })).toBeInTheDocument();
    expect(api.calls.find((c) => c.path === '/auth/password/reset')?.body).toEqual({
      token: 'abc123',
      password: 'a brand new phrase',
    });
  });
});
