import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AdminPlan } from '@vyntrix/contracts';
import { describe, expect, it, vi } from 'vitest';
import { systemInfo } from '../../../test/access-fixtures';
import { FakeApi, Reply } from '../../../test/fake-api';
import { makeMe } from '../../../test/fixtures';
import { setLocation } from '../../../test/navigation';
import { renderApp } from '../../../test/render';
import {
  ADMIN_IDS,
  makeActiveSession,
  makeAdminInvite,
  makeAdminPlan,
  makeAdminStats,
  makeAdminTitle,
  makeAdminUser,
  makeBasicPlan,
  makeLibrary,
  makeSettings,
} from './admin.fixtures';
import { DashboardView } from './dashboard/dashboard-view';
import { InvitesView } from './invites/invites-view';
import { LibrariesView } from './libraries/libraries-view';
import { PlansView } from './plans/plans-view';
import { SessionsView } from './sessions/sessions-view';
import { SettingsView } from './settings/settings-view';
import { TitlesView } from './titles/titles-view';
import { UsersView } from './users/users-view';

const owner = () => makeMe({ role: 'owner', profile: null });
const admin = () => makeMe({ role: 'admin', profile: null });

const lastCall = (api: FakeApi, method: string, path: string) => [...api.calls].reverse().find((c) => c.method === method && c.path === path);

describe('<SettingsView>', () => {
  const settingsApi = (settings = makeSettings({ secretsSet: ['metadata.tmdbApiKey'], envOverridden: ['transcoding.hwAccel'], values: { 'transcoding.hwAccel': 'vaapi' } })) => {
    const api = new FakeApi()
      .on('GET', '/system/info', () => systemInfo())
      .on('GET', '/admin/settings', () => settings)
      .on('PATCH', '/admin/settings', ({ body }) => {
        const patch = body as Record<string, unknown>;
        const secretsSet = new Set(settings.secretsSet);
        for (const [key, value] of Object.entries(patch)) {
          if (key === 'metadata.tmdbApiKey' || key === 'mail.smtpUrl') {
            if (value === '') secretsSet.delete(key);
            else secretsSet.add(key);
          } else settings.values[key] = value;
        }
        settings = { ...settings, secretsSet: [...secretsSet] };
        return settings;
      });
    return api;
  };

  it('shows a set secret without its value and replaces it on save', async () => {
    setLocation('/admin/settings?section=metadata');
    const api = settingsApi();
    renderApp(<SettingsView />, { api, me: owner() });
    const panel = await screen.findByRole('tabpanel', { name: 'Metadata' });
    expect(within(panel).getByText('Set')).toBeInTheDocument();
    expect(panel.innerHTML).not.toContain('••••••<');
    await userEvent.click(within(panel).getByRole('button', { name: 'Replace TMDB API key' }));
    await userEvent.type(within(panel).getByLabelText('TMDB API key'), '0123456789abcdef');
    await userEvent.click(within(panel).getByRole('button', { name: 'Save changes' }));
    await screen.findByText('Metadata settings saved');
    expect(lastCall(api, 'PATCH', '/admin/settings')?.body).toEqual({ 'metadata.tmdbApiKey': '0123456789abcdef' });
  });

  it('clears a secret with an empty string', async () => {
    setLocation('/admin/settings?section=email');
    const api = settingsApi(makeSettings({ secretsSet: ['mail.smtpUrl'] }));
    renderApp(<SettingsView />, { api, me: owner() });
    const panel = await screen.findByRole('tabpanel', { name: 'Email' });
    await userEvent.click(within(panel).getByRole('button', { name: 'Clear SMTP URL' }));
    expect(within(panel).getByText('Removed on save')).toBeInTheDocument();
    await userEvent.click(within(panel).getByRole('button', { name: 'Save changes' }));
    await screen.findByText('Email settings saved');
    expect(lastCall(api, 'PATCH', '/admin/settings')?.body).toEqual({ 'mail.smtpUrl': '' });
    expect(await within(await screen.findByRole('tabpanel', { name: 'Email' })).findByText('Not set')).toBeInTheDocument();
  });

  it('shows environment-overridden values read-only with the variable name', async () => {
    setLocation('/admin/settings?section=transcoding');
    renderApp(<SettingsView />, { api: settingsApi(), me: owner() });
    const panel = await screen.findByRole('tabpanel', { name: 'Transcoding' });
    expect(within(panel).getByRole('combobox', { name: /Hardware acceleration/ })).toBeDisabled();
    expect(within(panel).getByText('HW_ACCEL')).toBeInTheDocument();
    expect(within(panel).getByText(/Set by the environment variable HW_ACCEL/)).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'Save changes' })).toBeDisabled();
  });

  it('keeps secrets read-only for admins who are not the owner', async () => {
    setLocation('/admin/settings?section=metadata');
    renderApp(<SettingsView />, { api: settingsApi(), me: admin() });
    const panel = await screen.findByRole('tabpanel', { name: 'Metadata' });
    expect(within(panel).getAllByText('Only the owner can change secret keys.')).toHaveLength(3);
    expect(within(panel).queryByRole('button', { name: /Replace/ })).toBeNull();
    expect(within(panel).getByRole('textbox', { name: /Metadata language/ })).toBeEnabled();
  });

  it('has no payments section any more', async () => {
    setLocation('/admin/settings?section=payments');
    renderApp(<SettingsView />, { api: settingsApi(), me: owner() });
    const tabs = await screen.findByRole('tablist', { name: 'Settings sections' });
    expect(within(tabs).getAllByRole('tab').map((t) => t.textContent)).toEqual(['Metadata', 'Email', 'Transcoding', 'Legal', 'General']);
    expect(screen.getByRole('tabpanel', { name: 'Metadata' })).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/Stripe|currency/i);
  });

  it('validates before saving and persists normal fields', async () => {
    setLocation('/admin/settings?section=general');
    const api = settingsApi();
    renderApp(<SettingsView />, { api, me: owner() });
    const panel = await screen.findByRole('tabpanel', { name: 'General' });
    const name = within(panel).getByLabelText('Server name');
    await userEvent.clear(name);
    await userEvent.click(within(panel).getByRole('button', { name: 'Save changes' }));
    expect(await within(panel).findByText('Enter a name.')).toBeInTheDocument();
    expect(lastCall(api, 'PATCH', '/admin/settings')).toBeUndefined();
    await userEvent.type(name, 'Rivera Cinema');
    const signUps = within(panel).getByRole('switch', { name: 'Anyone can sign up' });
    expect(signUps).toHaveAccessibleDescription(expect.stringContaining('Off: people join with an invite link (Admin → Invites).'));
    await userEvent.click(signUps);
    await userEvent.click(within(panel).getByRole('button', { name: 'Save changes' }));
    await screen.findByText('General settings saved');
    expect(lastCall(api, 'PATCH', '/admin/settings')?.body).toEqual({ 'server.name': 'Rivera Cinema', 'registration.open': true });
  });
});

describe('<PlansView> (access levels)', () => {
  const plansApi = () => {
    let plans = [makeAdminPlan(), makeBasicPlan()];
    const api = new FakeApi()
      .on('GET', '/system/info', () => systemInfo())
      .on('GET', '/admin/libraries', () => [makeLibrary()])
      .on('GET', '/admin/plans', () => plans)
      .on('PATCH', `/admin/plans/${ADMIN_IDS.standardPlan}`, ({ body }) => {
        const patch = body as Partial<AdminPlan>;
        if (patch.isDefault) plans = plans.map((p) => ({ ...p, isDefault: false }));
        plans = plans.map((p) => (p.id === ADMIN_IDS.standardPlan ? { ...p, ...patch } : p));
        return plans.find((p) => p.id === ADMIN_IDS.standardPlan);
      });
    return api;
  };

  it('lists levels with what they allow and how many accounts have them, with no prices', async () => {
    renderApp(<PlansView />, { api: plansApi(), me: owner() });
    expect(screen.getByRole('heading', { level: 1, name: 'Access levels' })).toBeInTheDocument();
    expect(screen.getByText(/Viewers never pay/)).toBeInTheDocument();
    const family = await screen.findByRole('article', { name: 'Family' });
    expect(within(family).getByText('3 accounts')).toBeInTheDocument();
    expect(within(family).getByText('Up to Full HD')).toBeInTheDocument();
    expect(within(family).getByText('All libraries')).toBeInTheDocument();
    const friends = screen.getByRole('article', { name: 'Friends' });
    expect(within(friends).getByText('1 account')).toBeInTheDocument();
    expect(within(friends).getByText('Default for new sign-ups')).toBeInTheDocument();
    expect(within(friends).getByText('Movies')).toBeInTheDocument();
    // Friends (sort order 0) comes first.
    expect(screen.getAllByRole('article').map((a) => a.getAttribute('aria-labelledby'))).toEqual([`plan-${ADMIN_IDS.basicPlan}`, `plan-${ADMIN_IDS.standardPlan}`]);
    expect(document.body).not.toHaveTextContent(/\$|price|Stripe|subscriber/i);
  });

  it('makes a level the default for new sign-ups', async () => {
    const api = plansApi();
    renderApp(<PlansView />, { api, me: owner() });
    await userEvent.click(within(await screen.findByRole('article', { name: 'Family' })).getByRole('button', { name: 'Edit Family' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit Family' });
    expect(within(dialog).queryByRole('textbox', { name: /Price|Currency/ })).toBeNull();
    const isDefault = within(dialog).getByRole('switch', { name: 'Default for new sign-ups' });
    expect(isDefault).not.toBeChecked();
    await userEvent.click(isDefault);
    await waitFor(() => expect(isDefault).toHaveAccessibleDescription('People who sign up on their own get this level instead of Friends.'));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await screen.findByText('Family saved');
    expect(lastCall(api, 'PATCH', `/admin/plans/${ADMIN_IDS.standardPlan}`)?.body).toEqual({ isDefault: true });
    await waitFor(() => expect(within(screen.getByRole('article', { name: 'Family' })).getByText('Default for new sign-ups')).toBeInTheDocument());
    expect(within(screen.getByRole('article', { name: 'Friends' })).queryByText('Default for new sign-ups')).toBeNull();
  });

  it('does not let an inactive level be the default, and shows the server’s reason when it refuses', async () => {
    const api = plansApi().on('PATCH', `/admin/plans/${ADMIN_IDS.standardPlan}`, () => {
      throw Reply.error(409, 'conflict', 'Another level was made the default meanwhile; reload and try again');
    });
    renderApp(<PlansView />, { api, me: owner() });
    await userEvent.click(within(await screen.findByRole('article', { name: 'Family' })).getByRole('button', { name: 'Edit Family' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit Family' });
    const isDefault = within(dialog).getByRole('switch', { name: 'Default for new sign-ups' });
    await userEvent.click(within(dialog).getByRole('switch', { name: 'Active' }));
    expect(isDefault).toBeDisabled();
    expect(isDefault).toHaveAccessibleDescription('Only an active level can be the default.');
    await userEvent.click(within(dialog).getByRole('switch', { name: 'Active' }));
    await userEvent.click(isDefault);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    expect(await within(dialog).findByText('Another level was made the default meanwhile; reload and try again.')).toBeInTheDocument();
  });
});

describe('<InvitesView>', () => {
  const invitesApi = (initial = [makeAdminInvite()]) => {
    let invites = initial;
    const api = new FakeApi()
      .on('GET', '/system/info', () => systemInfo())
      .on('GET', '/admin/plans', () => [makeAdminPlan(), makeBasicPlan(), makeAdminPlan({ id: 'aaaaaaaa-0000-4000-8000-000000000003', slug: 'old', name: 'Old', isActive: false })])
      .on('GET', '/admin/invites', () => invites)
      .on('POST', '/admin/invites', ({ body }) => {
        const input = body as { planId: string; note: string | null; maxUses: number; expiresInDays: number | null; accessDays: number | null };
        const invite = makeAdminInvite({
          id: '99999999-0000-4000-8000-000000000002',
          note: input.note,
          planId: input.planId,
          planName: input.planId === ADMIN_IDS.basicPlan ? 'Friends' : 'Family',
          maxUses: input.maxUses,
          uses: 0,
          accessDays: input.accessDays,
          expiresAt: input.expiresInDays === null ? null : '2026-12-04T10:00:00.000Z',
        });
        invites = [invite, ...invites];
        return { invite, code: 'k3yC0de-For-Mom_123', url: 'https://watch.example.com/invite/k3yC0de-For-Mom_123' };
      })
      .on('DELETE', `/admin/invites/${ADMIN_IDS.invite}`, () => {
        invites = invites.map((i) => (i.id === ADMIN_IDS.invite ? { ...i, status: 'revoked' as const, revokedAt: '2026-11-21T10:00:00.000Z' } : i));
        return { ok: true };
      });
    return api;
  };

  it('lists invite links with who they are for, level, uses, expiry, access length, status and creator', async () => {
    const api = invitesApi([
      makeAdminInvite(),
      makeAdminInvite({ id: '99999999-0000-4000-8000-000000000003', note: null, planName: 'Friends', uses: 1, maxUses: 1, status: 'used_up', accessDays: 30, expiresAt: null }),
      makeAdminInvite({ id: '99999999-0000-4000-8000-000000000004', note: 'The Smiths', status: 'expired' }),
      makeAdminInvite({ id: '99999999-0000-4000-8000-000000000005', note: 'Neighbors', status: 'revoked', revokedAt: '2026-11-21T10:00:00.000Z' }),
    ]);
    renderApp(<InvitesView />, { api, me: owner() });
    const table = await screen.findByRole('table', { name: 'Invite links' });
    await within(table).findByText('Grandma');
    const rows = within(table).getAllByRole('row');
    const grandma = rows.find((r) => r.textContent?.includes('Grandma'))!;
    expect(grandma).toHaveTextContent('Family');
    expect(within(grandma).getAllByText(/1 of 5/).length).toBeGreaterThan(0);
    expect(grandma).toHaveTextContent('Dec 4, 2026');
    expect(grandma).toHaveTextContent('No end date');
    expect(grandma).toHaveTextContent('Active');
    expect(grandma).toHaveTextContent('owner@example.test');
    const used = rows.find((r) => r.textContent?.includes('Friends invite'))!;
    expect(used).toHaveTextContent('Used up');
    expect(used).toHaveTextContent('Never');
    expect(used).toHaveTextContent('30 days');
    expect(rows.find((r) => r.textContent?.includes('The Smiths'))).toHaveTextContent('Expired');
    expect(rows.find((r) => r.textContent?.includes('Neighbors'))).toHaveTextContent('Revoked');
    // Only working links can be revoked.
    expect(within(table).getAllByRole('button', { name: /^Revoke/ })).toHaveLength(1);
    expect(screen.getByText('1 active link · 4 in total')).toBeInTheDocument();
  });

  it('makes a link and shows it once, with a Copy button', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const api = invitesApi([]);
    renderApp(<InvitesView />, { api, me: owner() });
    await userEvent.click((await screen.findAllByRole('button', { name: 'New invite link' }))[0]!);
    const dialog = await screen.findByRole('dialog', { name: 'New invite link' });
    // Starts with the default level; inactive levels are not offered.
    await waitFor(() => expect(within(dialog).getByRole('combobox', { name: /Access level/ })).toHaveTextContent('Friends (default)'));
    await userEvent.click(within(dialog).getByRole('combobox', { name: /Access level/ }));
    expect(screen.queryByRole('option', { name: /Old/ })).toBeNull();
    await userEvent.click(await screen.findByRole('option', { name: /Family/ }));
    expect(within(dialog).getByRole('textbox', { name: 'How many people can use it' })).toHaveValue('1');
    expect(within(dialog).getByRole('textbox', { name: 'Link expires after' })).toHaveValue('14');
    expect(within(dialog).getByRole('checkbox', { name: 'No end date' })).toBeChecked();
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Who is it for?' }), 'Mom');
    const uses = within(dialog).getByRole('textbox', { name: 'How many people can use it' });
    await userEvent.clear(uses);
    await userEvent.type(uses, '101');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Make invite link' }));
    expect(await within(dialog).findByText('Use 1 to 100 people.')).toBeInTheDocument();
    expect(lastCall(api, 'POST', '/admin/invites')).toBeUndefined();
    await userEvent.clear(uses);
    await userEvent.type(uses, '2');
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'No end date' }));
    const days = within(dialog).getByRole('textbox', { name: 'Access lasts' });
    await userEvent.clear(days);
    await userEvent.type(days, '90');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Make invite link' }));

    const ready = await screen.findByRole('dialog', { name: 'Your invite link is ready' });
    expect(lastCall(api, 'POST', '/admin/invites')?.body).toEqual({ planId: ADMIN_IDS.standardPlan, note: 'Mom', maxUses: 2, expiresInDays: 14, accessDays: 90 });
    expect(within(ready).getByText('Copy it now')).toBeInTheDocument();
    expect(within(ready).getByText(/For safety the link is shown only once/)).toBeInTheDocument();
    expect(within(ready).getByRole('textbox', { name: 'Invite link' })).toHaveValue('https://watch.example.com/invite/k3yC0de-For-Mom_123');
    await userEvent.click(within(ready).getByRole('button', { name: 'Copy' }));
    expect(writeText).toHaveBeenCalledWith('https://watch.example.com/invite/k3yC0de-For-Mom_123');
    expect(await within(ready).findByRole('button', { name: 'Copied' })).toBeInTheDocument();
    await screen.findByText('Invite link copied');
    await userEvent.click(within(ready).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // The list shows the new link, never its address.
    expect(await screen.findByText('Mom')).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('k3yC0de');
  });

  it('revokes a link after saying that people who joined keep their access', async () => {
    const api = invitesApi();
    renderApp(<InvitesView />, { api, me: owner() });
    await userEvent.click(await screen.findByRole('button', { name: 'Revoke Grandma' }));
    const confirm = await screen.findByRole('dialog', { name: 'Revoke the invite link for Grandma?' });
    expect(confirm).toHaveTextContent('People who already joined keep their access.');
    await userEvent.click(within(confirm).getByRole('button', { name: 'Revoke link' }));
    await screen.findByText('Invite link revoked');
    expect(api.calls.some((c) => c.method === 'DELETE' && c.path === `/admin/invites/${ADMIN_IDS.invite}`)).toBe(true);
    const table = screen.getByRole('table', { name: 'Invite links' });
    await waitFor(() => expect(within(table).queryByRole('button', { name: 'Revoke Grandma' })).toBeNull());
    expect(within(table).getByText('Revoked')).toBeInTheDocument();
  });

  it('invites people from an empty page', async () => {
    renderApp(<InvitesView />, { api: invitesApi([]), me: owner() });
    expect(await screen.findByText('No invite links yet')).toBeInTheDocument();
  });
});

describe('<SessionsView>', () => {
  it('shows how each stream is delivered and stops one', async () => {
    let sessions = [makeActiveSession(), makeActiveSession({ id: 'eeeeeeee-0000-4000-8000-000000000002', method: 'direct_play', transcode: null, titleName: 'Paper Lanterns', state: 'paused' })];
    const api = new FakeApi()
      .on('GET', '/admin/sessions', () => sessions)
      .on('DELETE', `/admin/sessions/${ADMIN_IDS.session}`, () => {
        sessions = sessions.filter((s) => s.id !== ADMIN_IDS.session);
        return { ok: true };
      });
    renderApp(<SessionsView />, { api, me: owner() });
    const card = await screen.findByRole('article', { name: 'Harbor Lights watched by June' });
    expect(within(card).getByText('Transcode')).toBeInTheDocument();
    expect(within(card).getByText('VAAPI')).toBeInTheDocument();
    expect(within(card).getByText('0.8x')).toBeInTheDocument();
    expect(within(card).getByText('slower than real time')).toBeInTheDocument();
    const direct = screen.getByRole('article', { name: 'Paper Lanterns watched by June' });
    expect(within(direct).getByText('Direct play')).toBeInTheDocument();
    expect(within(direct).queryByText('Hardware acceleration')).toBeNull();
    expect(screen.getByText('transcoding', { exact: false })).toHaveTextContent('2 streams · 1 transcoding');
    await userEvent.click(within(card).getByRole('button', { name: 'Stop' }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Stop stream' }));
    await screen.findByText('Stream stopped');
    expect(api.calls.some((c) => c.method === 'DELETE' && c.path === `/admin/sessions/${ADMIN_IDS.session}`)).toBe(true);
    await waitFor(() => expect(screen.queryByRole('article', { name: 'Harbor Lights watched by June' })).toBeNull());
  });
});

describe('<TitlesView>', () => {
  it('takes its filters from the URL and searches as you type', async () => {
    setLocation('/admin/titles?status=unmatched');
    const queries: string[] = [];
    const api = new FakeApi()
      .on('GET', '/system/info', () => systemInfo())
      .on('GET', '/admin/libraries', () => [makeLibrary()])
      .on('GET', '/admin/titles', ({ url }) => {
        queries.push(url.search);
        const q = url.searchParams.get('q');
        const items = [makeAdminTitle({ metadataStatus: 'unmatched', title: 'Harbor Lights' }), makeAdminTitle({ id: 'cccccccc-0000-4000-8000-000000000002', title: 'Moonrise', metadataStatus: 'unmatched', isHidden: true })];
        return { items: q ? items.filter((t) => t.title.toLowerCase().includes(q.toLowerCase())) : items, nextCursor: null };
      });
    renderApp(<TitlesView />, { api, me: owner() });
    const table = await screen.findByRole('table', { name: 'Titles' });
    expect(await within(table).findByRole('link', { name: 'Harbor Lights' })).toHaveAttribute('href', `/admin/titles/${ADMIN_IDS.title}`);
    expect(queries[0]).toContain('status=unmatched');
    expect(within(table).getAllByText('Hidden').length).toBeGreaterThan(0);
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search titles' }), 'moon');
    await waitFor(() => expect(within(table).queryByRole('link', { name: 'Harbor Lights' })).toBeNull());
    expect(queries.at(-1)).toContain('q=moon');
    expect(queries.at(-1)).toContain('status=unmatched');
    await waitFor(() => expect(window.location.search).toBe('?q=moon&status=unmatched'));
  });
});

describe('<UsersView>', () => {
  const usersApi = () =>
    new FakeApi().on('GET', '/admin/users', () => ({
      items: [
        makeAdminUser(),
        makeAdminUser({
          id: 'dddddddd-0000-4000-8000-000000000002',
          email: 'kai@example.test',
          displayName: 'Kai',
          subscription: { id: 'ssssssss-0000-4000-8000-000000000001', planId: ADMIN_IDS.standardPlan, planName: 'Family', status: 'active', provider: 'manual', currentPeriodEnd: '2027-01-31T12:00:00.000Z' },
        }),
        makeAdminUser({ id: 'dddddddd-0000-4000-8000-000000000003', email: 'ada@example.test', displayName: 'Ada', role: 'admin' }),
      ],
      nextCursor: null,
      total: 3,
    }));

  it('shows each account’s access and filters by it', async () => {
    setLocation('/admin/users');
    renderApp(<UsersView />, { api: usersApi(), me: owner() });
    const table = await screen.findByRole('table', { name: 'Members' });
    expect(await within(table).findByRole('link', { name: 'Kai' })).toHaveAttribute('href', '/admin/users/dddddddd-0000-4000-8000-000000000002');
    expect(within(table).getByText('Given · until Jan 31, 2027')).toBeInTheDocument();
    expect(within(table).getAllByText('No access').length).toBeGreaterThan(0);
    expect(screen.getByText(/3 accounts/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('combobox', { name: 'Access' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Has access' }));
    await waitFor(() => expect(within(table).queryByRole('link', { name: 'June' })).toBeNull());
    expect(within(table).getByRole('link', { name: 'Kai' })).toBeInTheDocument();
    expect(window.location.search).toBe('?access=with');
  });

  it('opens on the people waiting for access from the dashboard link (staff never wait)', async () => {
    setLocation('/admin/users?access=none');
    renderApp(<UsersView />, { api: usersApi(), me: owner() });
    const table = await screen.findByRole('table', { name: 'Members' });
    expect(await within(table).findByRole('link', { name: 'June' })).toBeInTheDocument();
    expect(within(table).queryByRole('link', { name: 'Kai' })).toBeNull();
    expect(within(table).queryByRole('link', { name: 'Ada' })).toBeNull();
    expect(screen.getByRole('combobox', { name: 'Access' })).toHaveTextContent('Waiting for access');
  });

  it('adds a member with an access level, starting with the default one', async () => {
    setLocation('/admin/users');
    const api = usersApi()
      .on('GET', '/admin/plans', () => [makeAdminPlan(), makeBasicPlan()])
      .on('POST', '/admin/users', ({ body }) => makeAdminUser({ email: (body as { email: string }).email }));
    renderApp(<UsersView />, { api, me: owner() });
    await userEvent.click(await screen.findByRole('button', { name: 'Add member' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add member' });
    await waitFor(() => expect(within(dialog).getByRole('combobox', { name: 'Access level' })).toHaveTextContent('Friends'));
    await userEvent.type(within(dialog).getByRole('textbox', { name: /E-mail/ }), 'mo@example.test');
    await userEvent.type(within(dialog).getByLabelText(/Password/), 'a-long-enough-password-1');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add member' }));
    await screen.findByText('Member added');
    expect(lastCall(api, 'POST', '/admin/users')?.body).toMatchObject({ email: 'mo@example.test', role: 'user', planId: ADMIN_IDS.basicPlan });
  });
});

describe('<LibrariesView>', () => {
  it('adds a library with the folder browser', async () => {
    setLocation('/admin/libraries');
    let libraries: ReturnType<typeof makeLibrary>[] = [];
    const api = new FakeApi()
      .on('GET', '/system/info', () => systemInfo())
      .on('GET', '/admin/settings', () => makeSettings({ values: { 'metadata.language': 'de', 'metadata.country': 'DE' } }))
      .on('GET', '/admin/libraries', () => libraries)
      .on('GET', '/admin/media-files', () => ({ items: [], nextCursor: null }))
      .on('GET', '/admin/fs/browse', ({ url }) => {
        const path = url.searchParams.get('path');
        if (!path) return { path: null, parent: null, roots: ['/media'], entries: [{ name: 'media', path: '/media', isDirectory: true, mediaFileCount: 0 }], mediaFileCount: 0 };
        if (path === '/media')
          return { path, parent: null, roots: ['/media'], entries: [{ name: 'Movies', path: '/media/Movies', isDirectory: true, mediaFileCount: 0 }], mediaFileCount: 0 };
        return { path, parent: '/media', roots: ['/media'], entries: [], mediaFileCount: 12 };
      })
      .on('POST', '/admin/libraries', ({ body }) => {
        const created = makeLibrary({ ...(body as object), scan: { ...makeLibrary().scan, state: 'queued' } });
        libraries = [created];
        return created;
      });
    renderApp(<LibrariesView />, { api, me: owner() });
    await userEvent.click((await screen.findAllByRole('button', { name: 'Add library' }))[0]!);
    const dialog = await screen.findByRole('dialog', { name: 'Add library' });
    await waitFor(() => expect(within(dialog).getByLabelText('Country')).toHaveValue('DE'));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add library' }));
    expect(await within(dialog).findByText('Choose at least one folder.')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Choose folder' }));
    const browser = await screen.findByRole('dialog', { name: 'Choose a folder' });
    await userEvent.click(await within(browser).findByRole('button', { name: /\/media/ }));
    await userEvent.click(await within(browser).findByRole('button', { name: /^Movies/ }));
    expect(await within(browser).findByText('12 videos directly in this folder')).toBeInTheDocument();
    await userEvent.click(within(browser).getByRole('button', { name: 'Choose this folder' }));
    expect(within(dialog).getByTitle('/media/Movies')).toBeInTheDocument();
    expect(within(dialog).getByRole('textbox', { name: 'Name' })).toHaveValue('Movies');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add library' }));
    await screen.findByText('Movies added');
    expect(lastCall(api, 'POST', '/admin/libraries')?.body).toEqual({
      name: 'Movies',
      type: 'movies',
      paths: ['/media/Movies'],
      metadataProvider: 'tmdb',
      language: 'de',
      country: 'DE',
      watchForChanges: true,
      scanIntervalMinutes: 360,
      isEnabled: true,
    });
    expect(await screen.findByText('Waiting to scan…')).toBeInTheDocument();
  });
});

describe('<DashboardView>', () => {
  it('shows who has access and who is waiting, with no money figures', async () => {
    const stats = makeAdminStats({ access: { ...makeAdminStats().access, waiting: 2 } });
    const api = new FakeApi()
      .on('GET', '/system/info', () => systemInfo())
      .on('GET', '/admin/stats', () => stats)
      .on('GET', '/admin/libraries', () => [makeLibrary()])
      .on('GET', '/admin/jobs', () => [])
      .on('GET', '/admin/titles', () => ({ items: [], nextCursor: null }))
      .on('GET', '/admin/audit', () => ({ items: [], nextCursor: null }));
    renderApp(<DashboardView />, { api, me: owner() });
    const numbers = await screen.findByRole('region', { name: 'Key numbers' });
    const withAccess = await within(numbers).findByRole('link', { name: /People with access/ });
    await waitFor(() => expect(withAccess).toHaveTextContent('4'));
    expect(withAccess).toHaveAttribute('href', '/admin/plans');
    const waiting = within(numbers).getByRole('link', { name: /Waiting for access/ });
    expect(waiting).toHaveTextContent('2');
    expect(waiting).toHaveAttribute('href', '/admin/users?access=none');
    expect(within(numbers).getByText('Access ended').parentElement!.parentElement).toHaveTextContent('1');
    const chart = screen.getByRole('list', { name: 'People per access level' });
    expect(within(chart).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      expect.stringContaining('Friends: 1 person'),
      expect.stringContaining('Family: 3 people'),
    ]);
    expect(await screen.findByText('2 people are waiting for access')).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/MRR|Revenue|Subscri|Payments/i);
  });
});
