import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { systemInfo } from '../../../test/billing-fixtures';
import { FakeApi } from '../../../test/fake-api';
import { makeMe } from '../../../test/fixtures';
import { setLocation } from '../../../test/navigation';
import { renderApp } from '../../../test/render';
import {
  ADMIN_IDS,
  makeActiveSession,
  makeAdminPlan,
  makeAdminTitle,
  makeAdminUser,
  makeLibrary,
  makeSettings,
} from './admin.fixtures';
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
    setLocation('/admin/settings?section=payments');
    renderApp(<SettingsView />, { api: settingsApi(), me: admin() });
    const panel = await screen.findByRole('tabpanel', { name: 'Payments' });
    expect(within(panel).getAllByText('Only the owner can change secret keys.')).toHaveLength(2);
    expect(within(panel).queryByRole('button', { name: /Replace/ })).toBeNull();
    expect(within(panel).getByRole('textbox', { name: /Publishable key/ })).toBeEnabled();
    await waitFor(() => expect(screen.getByLabelText('Webhook address')).toHaveValue(`${systemInfo().publicUrl}/api/v1/billing/webhook`));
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
    await userEvent.click(within(panel).getByRole('switch', { name: 'Registration open' }));
    await userEvent.click(within(panel).getByRole('button', { name: 'Save changes' }));
    await screen.findByText('General settings saved');
    expect(lastCall(api, 'PATCH', '/admin/settings')?.body).toEqual({ 'server.name': 'Rivera Cinema', 'registration.open': false });
  });
});

describe('<PlansView>', () => {
  it('lists plans with Stripe status and validates the edit form', async () => {
    let plan = makeAdminPlan();
    const api = new FakeApi()
      .on('GET', '/system/info', () => systemInfo())
      .on('GET', '/admin/libraries', () => [makeLibrary()])
      .on('GET', '/admin/plans', () => [plan, makeAdminPlan({ id: ADMIN_IDS.basicPlan, slug: 'basic', name: 'Basic', priceCents: 0, isFeatured: false, subscriberCount: 0, sortOrder: 0 })])
      .on('PATCH', `/admin/plans/${ADMIN_IDS.standardPlan}`, ({ body }) => {
        plan = { ...plan, ...(body as object) };
        return plan;
      });
    renderApp(<PlansView />, { api, me: owner() });
    const card = await screen.findByRole('article', { name: 'Standard' });
    expect(within(card).getByText('$13.99/month')).toBeInTheDocument();
    expect(within(card).getByText(/Stripe sync: not connected/)).toBeInTheDocument();
    expect(screen.getByText('Payments are not set up')).toBeInTheDocument();
    await userEvent.click(within(card).getByRole('button', { name: 'Edit Standard' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit Standard' });
    const price = within(dialog).getByRole('textbox', { name: 'Price' });
    await userEvent.clear(price);
    await userEvent.type(price, '14,4x');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save plan' }));
    expect(await within(dialog).findByText('Enter an amount such as 9.99 (0 for a free plan).')).toBeInTheDocument();
    expect(lastCall(api, 'PATCH', `/admin/plans/${ADMIN_IDS.standardPlan}`)).toBeUndefined();
    await userEvent.clear(price);
    await userEvent.type(price, '14.49');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save plan' }));
    await screen.findByText('Standard saved');
    expect(lastCall(api, 'PATCH', `/admin/plans/${ADMIN_IDS.standardPlan}`)?.body).toEqual({ priceCents: 1449 });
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
  it('filters by subscription and links to the member page', async () => {
    const api = new FakeApi().on('GET', '/admin/users', () => ({
      items: [
        makeAdminUser(),
        makeAdminUser({
          id: 'dddddddd-0000-4000-8000-000000000002',
          email: 'kai@example.test',
          displayName: 'Kai',
          subscription: { id: 'ssssssss-0000-4000-8000-000000000001', planId: ADMIN_IDS.standardPlan, planName: 'Standard', status: 'active', provider: 'manual', currentPeriodEnd: null, cancelAtPeriodEnd: false },
        }),
      ],
      nextCursor: null,
      total: 2,
    }));
    renderApp(<UsersView />, { api, me: owner() });
    const table = await screen.findByRole('table', { name: 'Members' });
    expect(await within(table).findByRole('link', { name: 'Kai' })).toHaveAttribute('href', '/admin/users/dddddddd-0000-4000-8000-000000000002');
    expect(within(table).getByText('Complimentary · Active')).toBeInTheDocument();
    expect(screen.getByText(/2 accounts/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('combobox', { name: 'Subscription' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Complimentary' }));
    await waitFor(() => expect(within(table).queryByRole('link', { name: 'June' })).toBeNull());
    expect(within(table).getByRole('link', { name: 'Kai' })).toBeInTheDocument();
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
