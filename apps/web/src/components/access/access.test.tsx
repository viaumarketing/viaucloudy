import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Me } from '@vyntrix/contracts';
import { describe, expect, it } from 'vitest';
import { emptyLegal, familyPlan, makeInvitePreview, makeSubscription, systemInfo } from '../../../test/access-fixtures';
import { FakeApi, Reply } from '../../../test/fake-api';
import { kidsProfile, makeMe } from '../../../test/fixtures';
import { navigation } from '../../../test/navigation';
import { renderApp } from '../../../test/render';
import { AccessCard, accessEndSummary } from './access-card';
import { inviteCodeFrom, isInviteCode } from './invite-code';
import { InviteView } from './invite-view';
import { NoAccessView } from './no-access-view';

const CODE = 'Abc-123_xyzQ';

const baseApi = (legal = emptyLegal()) =>
  new FakeApi()
    .on('GET', '/system/info', () => systemInfo({ registrationOpen: false }))
    .on('GET', '/system/legal', () => legal);

const withoutAccess = (overrides: Parameters<typeof makeMe>[0] = {}) =>
  makeMe({ ...overrides, entitlements: { active: false, planName: null, ...overrides.entitlements } });

const withAccess = (subscription = makeSubscription()): Me => ({
  ...makeMe({ entitlements: { planName: subscription.plan.name } }),
  subscription,
});

describe('inviteCodeFrom', () => {
  it('takes the code from a whole link, a path or the bare code', () => {
    expect(inviteCodeFrom(`https://media.example.com/invite/${CODE}`)).toBe(CODE);
    expect(inviteCodeFrom(` media.example.com/invite/${CODE}?utm=x#top `)).toBe(CODE);
    expect(inviteCodeFrom(`/invite/${CODE}/`)).toBe(CODE);
    expect(inviteCodeFrom(CODE)).toBe(CODE);
  });

  it('refuses anything that is not an invite code', () => {
    expect(inviteCodeFrom('')).toBeNull();
    expect(inviteCodeFrom('short')).toBeNull();
    expect(inviteCodeFrom('https://media.example.com/browse')).toBeNull();
    expect(inviteCodeFrom('https://media.example.com/invite/has%20space')).toBeNull();
    expect(inviteCodeFrom('https://media.example.com/invite/%E0%A4%A')).toBeNull();
    expect(isInviteCode('x'.repeat(65))).toBe(false);
  });
});

describe('<AccessCard>', () => {
  it('shows the access level, its limits and how long it lasts', async () => {
    const access = makeSubscription({
      plan: { ...familyPlan(), libraryNames: ['Movies', 'Kids'] },
      currentPeriodEnd: '2027-03-01T12:00:00.000Z',
    });
    renderApp(<AccessCard />, { api: baseApi({ ...emptyLegal(), contactEmail: 'owner@home.example' }), me: withAccess(access) });
    expect(await screen.findByText('Family')).toBeInTheDocument();
    expect(screen.getByText('Your access ends on Mar 1, 2027.')).toBeInTheDocument();
    expect(screen.getByText('4K')).toBeInTheDocument();
    expect(screen.getByText('Movies, Kids')).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'owner@home.example' })).toHaveAttribute(
      'href',
      'mailto:owner@home.example?subject=My%20access',
    );
    expect(screen.queryByRole('textbox', { name: /invite link/i })).not.toBeInTheDocument();
  });

  it('describes access without an end date and old bought plans', () => {
    expect(accessEndSummary({ provider: 'manual', currentPeriodEnd: null })).toBe('Your access has no end date.');
    expect(accessEndSummary({ provider: 'stripe', currentPeriodEnd: '2027-01-05T12:00:00.000Z' })).toBe(
      'Bought earlier. It ends on Jan 5, 2027 and isn’t renewed.',
    );
  });

  it('lets an account without access use an invite link', async () => {
    const after = withAccess();
    const api = baseApi().on('POST', '/invites/redeem', () => after.subscription);
    const { setMe } = renderApp(<AccessCard />, { api, me: withoutAccess() });
    expect(await screen.findByText('No access yet')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Use invite link' }));
    expect(await screen.findByText('Paste your invite link.')).toBeInTheDocument();
    await userEvent.type(screen.getByRole('textbox', { name: /invite link/i }), 'not a link');
    await userEvent.click(screen.getByRole('button', { name: 'Use invite link' }));
    expect(await screen.findByText(/doesn’t look like an invite link/)).toBeInTheDocument();
    expect(api.calls.some((c) => c.path === '/invites/redeem')).toBe(false);

    setMe(after);
    await userEvent.clear(screen.getByRole('textbox', { name: /invite link/i }));
    await userEvent.type(screen.getByRole('textbox', { name: /invite link/i }), `https://media.example.com/invite/${CODE}`);
    await userEvent.click(screen.getByRole('button', { name: 'Use invite link' }));
    expect(await screen.findByText('You’re in!')).toBeInTheDocument();
    expect(api.calls.find((c) => c.path === '/invites/redeem')?.body).toEqual({ code: CODE });
    // `me` was refreshed: the card now shows the new access.
    expect(await screen.findByText('Friends')).toBeInTheDocument();
  });

  it('explains an invite link that no longer works', async () => {
    const api = baseApi().on('POST', '/invites/redeem', () => {
      throw Reply.error(404, 'invite_invalid');
    });
    renderApp(<AccessCard />, { api, me: withoutAccess() });
    await userEvent.type(await screen.findByRole('textbox', { name: /invite link/i }), CODE);
    await userEvent.click(screen.getByRole('button', { name: 'Use invite link' }));
    expect(await screen.findByText(/doesn’t work any more/)).toBeInTheDocument();
  });

  it('sends a kids profile to a grown-up instead of offering the invite form', async () => {
    renderApp(<AccessCard />, { api: baseApi(), me: withoutAccess({ profile: kidsProfile() }) });
    expect(await screen.findByText('Invite links need a grown-up')).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: /invite link/i })).not.toBeInTheDocument();
  });

  it('points the owner to invite links and access levels', async () => {
    renderApp(<AccessCard />, { api: baseApi(), me: makeMe({ role: 'owner' }) });
    expect(await screen.findByText('You run this server')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Invite people' })).toHaveAttribute('href', '/admin/invites');
    expect(screen.getByRole('link', { name: 'Access levels' })).toHaveAttribute('href', '/admin/plans');
  });
});

describe('<NoAccessView>', () => {
  it('checks again for access the owner gave meanwhile', async () => {
    const { setMe } = renderApp(<NoAccessView notice="welcome" next="/title/t1" />, {
      api: baseApi(),
      me: withoutAccess(),
    });
    expect(await screen.findByRole('heading', { name: 'Waiting for access' })).toBeInTheDocument();
    expect(screen.getByText('Welcome to Cloud Nine')).toBeInTheDocument();
    expect(screen.getByText('robin@example.test')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Check again' }));
    expect(await screen.findByText('Still waiting')).toBeInTheDocument();

    setMe(withAccess());
    await userEvent.click(screen.getByRole('button', { name: 'Check again' }));
    expect(await screen.findByRole('heading', { name: 'You have access' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Start watching' })).toHaveAttribute('href', '/title/t1');
  });

  it('continues once an invite link gave access', async () => {
    const after = withAccess();
    const api = baseApi().on('POST', '/invites/redeem', () => after.subscription);
    const { setMe } = renderApp(<NoAccessView next={null} />, { api, me: withoutAccess() });
    const field = await screen.findByRole('textbox', { name: /invite link/i });
    setMe(after);
    await userEvent.type(field, CODE);
    await userEvent.click(screen.getByRole('button', { name: 'Use invite link' }));
    await waitFor(() => expect(navigation.router.push).toHaveBeenCalledWith('/browse'));
  });
});

describe('<InviteView>', () => {
  const inviteApi = () => baseApi().on('GET', `/invites/${CODE}`, () => makeInvitePreview({ accessDays: 30 }));

  it('shows what the invite gives and how to join when signed out', async () => {
    renderApp(<InviteView code={CODE} />, { api: inviteApi() });
    expect(await screen.findByRole('heading', { name: 'You’re invited to Cloud Nine' })).toBeInTheDocument();
    expect(screen.getByText('Friends')).toBeInTheDocument();
    expect(screen.getByText('Access lasts 30 days from when you join')).toBeInTheDocument();
    expect(screen.getByText('Use this link by Dec 31, 2026')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Create your account' })).toHaveAttribute('href', `/signup?invite=${CODE}`);
    expect(screen.getByRole('link', { name: 'I already have an account' })).toHaveAttribute(
      'href',
      `/login?next=%2Finvite%2F${CODE}`,
    );
  });

  it('joins with the signed-in account (replacing its access) and goes to watch', async () => {
    const before = withAccess();
    const after = withAccess(makeSubscription({ plan: familyPlan() }));
    const api = inviteApi().on('POST', '/invites/redeem', () => after.subscription);
    const { setMe } = renderApp(<InviteView code={CODE} />, { api, me: before });
    expect(await screen.findByText(/Joining with this link replaces it/)).toBeInTheDocument();
    setMe(after);
    await userEvent.click(screen.getByRole('button', { name: 'Join as robin@example.test' }));
    await waitFor(() => expect(navigation.router.push).toHaveBeenCalledWith('/browse'));
    expect(api.calls.find((c) => c.path === '/invites/redeem')?.body).toEqual({ code: CODE });
  });

  it('shows the error when joining fails', async () => {
    const api = inviteApi().on('POST', '/invites/redeem', () => {
      throw Reply.error(404, 'invite_invalid');
    });
    renderApp(<InviteView code={CODE} />, { api, me: withoutAccess() });
    await userEvent.click(await screen.findByRole('button', { name: 'Join as robin@example.test' }));
    expect(await screen.findByText(/doesn’t work any more/)).toBeInTheDocument();
    expect(navigation.router.push).not.toHaveBeenCalled();
  });

  it('tells the owner the link is for someone else', async () => {
    renderApp(<InviteView code={CODE} />, { api: inviteApi(), me: makeMe({ role: 'owner' }) });
    expect(await screen.findByText(/Send this link to the person you want to invite/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Join/ })).not.toBeInTheDocument();
  });

  it('can sign out to join with another account', async () => {
    const { session } = renderApp(<InviteView code={CODE} />, { api: inviteApi(), me: withoutAccess() });
    await userEvent.click(await screen.findByRole('button', { name: 'Sign out' }));
    expect(await screen.findByRole('link', { name: 'Create your account' })).toBeInTheDocument();
    expect(session.getSnapshot().status).toBe('signedOut');
  });

  it('explains a link that does not work', async () => {
    const api = baseApi().on('GET', `/invites/${CODE}`, () => {
      throw Reply.error(404, 'invite_invalid');
    });
    renderApp(<InviteView code={CODE} />, { api });
    expect(await screen.findByRole('heading', { name: 'This invite link doesn’t work' })).toBeInTheDocument();
    renderApp(<InviteView code={null} />, { api: baseApi() });
    expect(await screen.findAllByRole('heading', { name: 'This invite link doesn’t work' })).toHaveLength(2);
  });
});
