import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Device, DeviceCodeInfo } from '@vyntrix/contracts';
import { describe, expect, it } from 'vitest';
import { emptyLegal, systemInfo } from '../../../test/access-fixtures';
import { FakeApi, Reply } from '../../../test/fake-api';
import { accessTokenFor, IDS, kidsProfile, makeMe, makeProfile, teenProfile } from '../../../test/fixtures';
import { setLocation } from '../../../test/navigation';
import { renderApp } from '../../../test/render';
import { AccountDetails, AccountSecurity } from './account-details';
import { ActivateFlow } from './activate-flow';
import { profileAllowance, ProfilesOverview } from './profiles-overview';
import { deviceActivity, DevicesView } from './devices-view';

const baseApi = () =>
  new FakeApi()
    .on('GET', '/system/info', () => systemInfo())
    .on('GET', '/system/legal', () => emptyLegal());

const tvCode = (overrides: Partial<DeviceCodeInfo> = {}): DeviceCodeInfo => ({
  userCode: 'BCDF-GH23',
  deviceName: 'Living room TV',
  platform: 'android_tv',
  expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
  ...overrides,
});

describe('<ActivateFlow>', () => {
  it('formats the typed code, looks it up and approves the device', async () => {
    const api = baseApi()
      .on('GET', '/auth/device-code/BCDF-GH23', () => tvCode())
      .on('POST', '/auth/device-code/approve', () => ({ ok: true }));
    renderApp(<ActivateFlow />, { api, me: makeMe() });
    const input = await screen.findByLabelText('Code shown on your TV');
    await userEvent.type(input, 'bcdf gh23');
    expect(input).toHaveValue('BCDF-GH23');
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('heading', { name: 'Living room TV' })).toBeInTheDocument();
    expect(screen.getByText('Android TV')).toBeInTheDocument();
    expect(screen.getByText(/Code expires in/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Approve sign-in' }));
    expect(await screen.findByRole('heading', { name: 'Your TV is signed in' })).toBeInTheDocument();
    expect(api.calls.find((c) => c.path === '/auth/device-code/approve')?.body).toEqual({
      userCode: 'BCDF-GH23',
      approve: true,
    });
  });

  it('accepts a pasted code and can deny the request', async () => {
    const api = baseApi()
      .on('GET', '/auth/device-code/BCDF-GH23', () => tvCode())
      .on('POST', '/auth/device-code/approve', () => ({ ok: true }));
    renderApp(<ActivateFlow />, { api, me: makeMe() });
    const input = await screen.findByLabelText('Code shown on your TV');
    await userEvent.click(input);
    await userEvent.paste(' bcdf-gh23 ');
    expect(input).toHaveValue('BCDF-GH23');
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Deny' }));
    expect(await screen.findByRole('heading', { name: 'Sign-in denied' })).toBeInTheDocument();
    expect(api.calls.find((c) => c.path === '/auth/device-code/approve')?.body).toEqual({
      userCode: 'BCDF-GH23',
      approve: false,
    });
  });

  it('forgets the link’s code once it is used, so a reload does not look up a dead code', async () => {
    setLocation('/activate?code=BCDF-GH23');
    const api = baseApi()
      .on('GET', '/auth/device-code/BCDF-GH23', () => tvCode())
      .on('POST', '/auth/device-code/approve', () => ({ ok: true }));
    renderApp(<ActivateFlow initialCode="BCDF-GH23" />, { api, me: makeMe() });
    await userEvent.click(await screen.findByRole('button', { name: 'Approve sign-in' }));
    expect(await screen.findByRole('heading', { name: 'Your TV is signed in' })).toBeInTheDocument();
    expect(window.location.search).toBe('');
    expect(window.location.pathname).toBe('/activate');
  });

  it('forgets an unknown code from the link', async () => {
    setLocation('/activate?code=ZZZZ-ZZZZ');
    const api = baseApi().on('GET', '/auth/device-code/ZZZZ-ZZZZ', () => {
      throw Reply.error(404, 'not_found');
    });
    renderApp(<ActivateFlow initialCode="ZZZZ-ZZZZ" />, { api, me: makeMe() });
    expect(await screen.findByText(/That code didn’t work/)).toBeInTheDocument();
    expect(window.location.search).toBe('');
  });

  it('starts from a code in the link', async () => {
    const api = baseApi().on('GET', '/auth/device-code/BCDF-GH23', () => tvCode());
    renderApp(<ActivateFlow initialCode="BCDF-GH23" />, { api, me: makeMe() });
    expect(await screen.findByRole('heading', { name: 'Living room TV' })).toBeInTheDocument();
  });

  it('explains unknown, expired or used codes and returns to the field', async () => {
    const api = baseApi().on('GET', '/auth/device-code/ZZZZ-ZZZZ', () => {
      throw Reply.error(404, 'not_found');
    });
    renderApp(<ActivateFlow />, { api, me: makeMe() });
    await userEvent.type(await screen.findByLabelText('Code shown on your TV'), 'zzzzzzzz');
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText(/That code didn’t work. It may have expired or already been used/)).toBeInTheDocument();
    expect(screen.getByLabelText('Code shown on your TV')).toHaveAttribute('aria-invalid', 'true');
  });

  it('handles a code that was used meanwhile when approving', async () => {
    const api = baseApi()
      .on('GET', '/auth/device-code/BCDF-GH23', () => tvCode())
      .on('POST', '/auth/device-code/approve', () => {
        throw Reply.error(404, 'not_found');
      });
    renderApp(<ActivateFlow initialCode="BCDF-GH23" />, { api, me: makeMe() });
    await userEvent.click(await screen.findByRole('button', { name: 'Approve sign-in' }));
    expect(await screen.findByText(/That code didn’t work/)).toBeInTheDocument();
    expect(screen.getByLabelText('Code shown on your TV')).toHaveValue('');
  });

  it('blocks approval once the code has expired', async () => {
    const api = baseApi().on('GET', '/auth/device-code/BCDF-GH23', () =>
      tvCode({ expiresAt: new Date(Date.now() - 1000).toISOString() }),
    );
    renderApp(<ActivateFlow initialCode="BCDF-GH23" />, { api, me: makeMe() });
    expect(await screen.findByText('This code has expired')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Approve sign-in' })).toBeDisabled();
  });

  it('asks for all eight characters before looking anything up', async () => {
    const api = baseApi();
    renderApp(<ActivateFlow />, { api, me: makeMe() });
    await userEvent.type(await screen.findByLabelText('Code shown on your TV'), 'bcd');
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(screen.getByText('Enter all 8 characters of the code shown on your TV.')).toBeInTheDocument();
    expect(api.calls.some((c) => c.path.startsWith('/auth/device-code/'))).toBe(false);
  });

  it('needs a grown-up profile', async () => {
    const api = baseApi();
    renderApp(<ActivateFlow initialCode="BCDF-GH23" />, { api, me: makeMe({ profile: kidsProfile() }) });
    expect(await screen.findByText('Switch to a grown-up profile')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Switch profile' })).toHaveAttribute(
      'href',
      '/profiles?next=%2Factivate%3Fcode%3DBCDF-GH23',
    );
    expect(api.calls.some((c) => c.path.startsWith('/auth/device-code'))).toBe(false);
  });

  it('needs an 18+ profile: a teen profile cannot approve TV codes either', async () => {
    const api = baseApi();
    renderApp(<ActivateFlow initialCode="BCDF-GH23" />, { api, me: makeMe({ profile: teenProfile() }) });
    expect(await screen.findByText('Switch to a grown-up profile')).toBeInTheDocument();
    expect(screen.getByText(/isn’t available on a kids or teen profile/)).toBeInTheDocument();
    expect(api.calls.some((c) => c.path.startsWith('/auth/device-code'))).toBe(false);
  });
});

describe('<ProfilesOverview>', () => {
  const profilesApi = () =>
    baseApi()
      .on('GET', '/profiles', () => [makeProfile(), teenProfile()])
      .on('GET', '/profiles/avatars', () => ({ avatars: [] }));

  it('lets a teen (below 18+) session edit only its own profile, without loosening its limits', async () => {
    const api = profilesApi().on('PATCH', `/profiles/${IDS.teen}`, ({ body }) => ({ ...teenProfile(), ...(body as object) }));
    renderApp(<ProfilesOverview />, { api, me: makeMe({ profile: teenProfile() }) });
    expect(await screen.findByText('Profile settings need a grown-up')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Edit Sky' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit Robin' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add profile' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Switch profile' })).toHaveAttribute('href', '/profiles');

    await userEvent.click(screen.getByRole('button', { name: 'Edit Sky' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit profile' });
    // No lock, no delete; the rating can only go down.
    expect(within(dialog).queryByText('Profile lock')).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Delete profile' })).not.toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('combobox'));
    expect(await screen.findByRole('option', { name: /\(18\+\)/ })).toHaveAttribute('data-disabled');
    expect(screen.getByRole('option', { name: /\(7\+\)/ })).not.toHaveAttribute('data-disabled');
    await userEvent.keyboard('{Escape}');

    const name = within(dialog).getByRole('textbox', { name: 'Name' });
    await userEvent.clear(name);
    await userEvent.type(name, 'Skylar');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(api.calls.find((c) => c.method === 'PATCH')?.body).toMatchObject({
        name: 'Skylar',
        isKids: false,
        maturityLevel: 13,
      }),
    );
  });

  it('keeps every profile editable from an 18+ profile', async () => {
    renderApp(<ProfilesOverview />, { api: profilesApi(), me: makeMe() });
    expect(await screen.findByRole('button', { name: 'Edit Sky' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit Robin' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add profile' })).toBeInTheDocument();
    expect(screen.queryByText('Profile settings need a grown-up')).not.toBeInTheDocument();
  });

  describe('when the selected 18+ profile changed on another device meanwhile', () => {
    // This tab's access token still names Robin (see accessTokenFor). The server refuses such a stale token on
    // account routes (403 restricted_profile, failing closed); a refreshed token carries the session's current state.
    const robinsToken = `Bearer ${accessTokenFor(makeMe())}`;
    const restricted = () =>
      new Reply(403, {
        error: {
          code: 'forbidden',
          message: 'Editing other profiles is not available on a restricted profile. Switch to another profile first.',
          details: { reason: 'restricted_profile' },
        },
      });

    async function renameSky(app: ReturnType<typeof renderApp>, next: ReturnType<typeof makeMe>) {
      await userEvent.click(await screen.findByRole('button', { name: 'Edit Sky' }));
      const dialog = await screen.findByRole('dialog', { name: 'Edit profile' });
      app.setMe(next); // what refresh and /auth/me answer from now on
      const name = within(dialog).getByRole('textbox', { name: 'Name' });
      await userEvent.clear(name);
      await userEvent.type(name, 'Skylar');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
      return dialog;
    }

    it('deleted there: saves the edit with a refreshed token instead of calling this a restricted profile', async () => {
      let robinDeleted = false;
      const api = profilesApi()
        .on('GET', '/profiles', () => (robinDeleted ? [teenProfile()] : [makeProfile(), teenProfile()]))
        .on('PATCH', `/profiles/${IDS.teen}`, ({ body, authorization }) => {
          if (authorization === robinsToken) throw restricted();
          return { ...teenProfile(), ...(body as object) };
        });
      const app = renderApp(<ProfilesOverview />, { api, me: makeMe() });
      expect(await screen.findByRole('button', { name: 'Edit Robin' })).toBeInTheDocument();
      robinDeleted = true;
      const dialog = await renameSky(app, makeMe({ profile: null }));

      expect(await screen.findByText('Skylar is up to date.')).toBeInTheDocument();
      await waitFor(() => expect(dialog).not.toBeInTheDocument());
      expect(screen.queryByText(/not available on a restricted profile/)).not.toBeInTheDocument();
      expect(api.calls.filter((c) => c.method === 'PATCH').map((c) => c.authorization)).toEqual([
        robinsToken,
        `Bearer ${accessTokenFor(makeMe({ profile: null }))}`,
      ]);
      // The tab follows the server: no profile selected, the list without Robin, every profile still manageable.
      expect(app.session.getSnapshot()).toMatchObject({ status: 'signedIn', me: { profile: null } });
      await waitFor(() => expect(screen.queryByRole('button', { name: 'Edit Robin' })).not.toBeInTheDocument());
      expect(screen.getByRole('button', { name: 'Add profile' })).toBeInTheDocument();
    });

    it('made a teen profile there: the refusal stands and the page shows the restricted view', async () => {
      const robinAsTeen = makeProfile({ maturityLevel: 13 });
      const api = profilesApi().on('PATCH', `/profiles/${IDS.teen}`, () => {
        throw restricted();
      });
      const app = renderApp(<ProfilesOverview />, { api, me: makeMe() });
      const dialog = await renameSky(app, makeMe({ profile: robinAsTeen }));

      expect(await within(dialog).findByText(/not available on a restricted profile/)).toBeInTheDocument();
      expect(api.calls.filter((c) => c.method === 'PATCH')).toHaveLength(1);
      expect(await screen.findByText('Profile settings need a grown-up')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Add profile' })).not.toBeInTheDocument();
    });
  });
});

const device = (overrides: Partial<Device>): Device => ({
  id: IDS.device,
  name: 'Chrome on macOS',
  platform: 'web',
  appVersion: null,
  lastSeenAt: new Date().toISOString(),
  lastIp: '192.0.2.10',
  current: true,
  createdAt: '2026-11-01T10:00:00.000Z',
  ...overrides,
});

describe('<DevicesView>', () => {
  const otherId = '66666666-6666-4666-8666-666666666666';
  const devicesApi = () => {
    let list = [
      device({}),
      device({
        id: otherId,
        name: 'Living room TV',
        platform: 'android_tv',
        appVersion: '1.0.0',
        current: false,
        lastSeenAt: new Date(Date.now() - 3 * 3_600_000).toISOString(),
      }),
    ];
    return baseApi()
      .on('GET', '/devices', () => list)
      .on('DELETE', `/devices/${otherId}`, () => {
        list = list.filter((d) => d.id !== otherId);
        return { ok: true };
      })
      .on('POST', '/devices/sign-out-all', () => {
        list = list.filter((d) => d.current);
        return { ok: true };
      });
  };

  it('lists devices with the current one marked and signs another out', async () => {
    const api = devicesApi();
    renderApp(<DevicesView />, { api, me: makeMe() });
    expect(await screen.findByText('This device')).toBeInTheDocument();
    expect(screen.getByText('Android TV · App 1.0.0 · 192.0.2.10')).toBeInTheDocument();
    expect(screen.getByText(/Last used 3 hours ago/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Sign out Living room TV' }));
    const dialog = await screen.findByRole('dialog', { name: 'Sign out Living room TV?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Sign out device' }));
    await waitFor(() => expect(screen.queryByText('Living room TV')).not.toBeInTheDocument());
    expect(api.calls.some((c) => c.method === 'DELETE' && c.path === `/devices/${otherId}`)).toBe(true);
    expect(screen.getByText('This is the only device signed in to your account.')).toBeInTheDocument();
  });

  it('signs out every other device', async () => {
    const api = devicesApi();
    renderApp(<DevicesView />, { api, me: makeMe() });
    await userEvent.click(await screen.findByRole('button', { name: 'Sign out all other devices' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('1 device is signed out right away');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Sign out other devices' }));
    await waitFor(() => expect(api.calls.some((c) => c.path === '/devices/sign-out-all')).toBe(true));
    await waitFor(() => expect(screen.queryByText('Living room TV')).not.toBeInTheDocument());
  });

  it('is read-only for kids profiles', async () => {
    renderApp(<DevicesView />, { api: devicesApi(), me: makeMe({ profile: kidsProfile() }) });
    expect(await screen.findByText('Living room TV')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Sign out Living room TV/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sign out all other devices' })).not.toBeInTheDocument();
  });

  it('describes activity', () => {
    const now = Date.parse('2026-11-29T12:00:00.000Z');
    expect(
      deviceActivity({ current: false, lastSeenAt: '2026-11-28T12:00:00.000Z', createdAt: '2026-11-01T10:00:00.000Z' }, now),
    ).toBe('Last used yesterday · Signed in Nov 1, 2026');
    expect(deviceActivity({ current: true, lastSeenAt: '2026-11-28T12:00:00.000Z', createdAt: '2026-11-01T10:00:00.000Z' }, now)).toBe(
      'Active now · Signed in Nov 1, 2026',
    );
  });
});

describe('<AccountDetails>', () => {
  it('changes the email with the current password', async () => {
    const me = makeMe();
    const api = baseApi().on('PATCH', '/auth/account', ({ body }) => {
      const { currentPassword, email } = body as { currentPassword: string; email: string };
      if (currentPassword !== 'correct horse') throw Reply.error(403, 'invalid_credentials');
      return { ...me.user, email };
    });
    renderApp(<AccountDetails />, { api, me });
    await userEvent.click(await screen.findByRole('button', { name: 'Change email' }));
    const dialog = await screen.findByRole('dialog', { name: 'Change your email' });
    await userEvent.type(within(dialog).getByLabelText(/New email address/), 'robin.new@example.test');
    await userEvent.type(within(dialog).getByLabelText(/Current password/, { selector: 'input' }), 'wrong one');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Change email' }));
    expect(await within(dialog).findByText(/That password isn’t right/)).toBeInTheDocument();

    const password = within(dialog).getByLabelText(/Current password/, { selector: 'input' });
    await userEvent.clear(password);
    await userEvent.type(password, 'correct horse');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Change email' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(await screen.findByText('robin.new@example.test')).toBeInTheDocument();
  });

  it('reports an email address that is taken', async () => {
    const api = baseApi().on('PATCH', '/auth/account', () => {
      throw Reply.error(409, 'conflict');
    });
    renderApp(<AccountDetails />, { api, me: makeMe() });
    await userEvent.click(await screen.findByRole('button', { name: 'Change email' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/New email address/), 'taken@example.test');
    await userEvent.type(within(dialog).getByLabelText(/Current password/, { selector: 'input' }), 'correct horse');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Change email' }));
    expect(await within(dialog).findByText('Another account already uses this email address.')).toBeInTheDocument();
  });

  it('validates and changes the password', async () => {
    const api = baseApi().on('POST', '/auth/password/change', () => ({ ok: true }));
    renderApp(<AccountDetails />, { api, me: makeMe() });
    await userEvent.click(await screen.findByRole('button', { name: 'Change password' }));
    const dialog = await screen.findByRole('dialog', { name: 'Change your password' });
    const field = (label: RegExp) => within(dialog).getByLabelText(label, { selector: 'input' });
    await userEvent.type(field(/^Current password/), 'old password');
    await userEvent.type(field(/^New password/), 'a brand new password');
    await userEvent.type(field(/^Confirm new password/), 'a different password');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Change password' }));
    expect(await within(dialog).findByText('The passwords do not match.')).toBeInTheDocument();
    expect(api.calls.some((c) => c.path === '/auth/password/change')).toBe(false);

    await userEvent.clear(field(/^Confirm new password/));
    await userEvent.type(field(/^Confirm new password/), 'a brand new password');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Change password' }));
    await waitFor(() =>
      expect(api.calls.find((c) => c.path === '/auth/password/change')?.body).toEqual({
        currentPassword: 'old password',
        newPassword: 'a brand new password',
      }),
    );
    expect(await screen.findByText('Password changed')).toBeInTheDocument();
  });
});

describe('<AccountSecurity>', () => {
  it('signs out every other device after confirming', async () => {
    const api = baseApi().on('POST', '/devices/sign-out-all', () => ({ ok: true }));
    renderApp(<AccountSecurity />, { api, me: makeMe() });
    await userEvent.click(await screen.findByRole('button', { name: 'Sign out of all other devices' }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Sign out other devices' }));
    expect(await screen.findByText('Signed out everywhere else')).toBeInTheDocument();
  });
});

describe('profileAllowance', () => {
  it('names the account’s limit, or how to get more profiles without access', () => {
    expect(profileAllowance(5, true)).toBe(' Your account allows 5 profiles.');
    expect(profileAllowance(1, true)).toBe(' Your account allows 1 profile.');
    // An account whose access ended keeps one profile: "allows 1 profile" would describe access it does not have.
    expect(profileAllowance(1, false)).toBe(
      ' Once the server owner gives your account access, you can add profiles for everyone at home.',
    );
  });
});

