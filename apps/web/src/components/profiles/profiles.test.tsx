import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Me, Profile } from '@viaucloudy/contracts';
import { describe, expect, it, vi } from 'vitest';
import { FakeApi, Reply } from '../../../test/fake-api';
import { IDS, kidsProfile, lockedProfile, makeMe, makeProfile, makeTokens, teenProfile } from '../../../test/fixtures';
import { navigation } from '../../../test/navigation';
import { renderApp } from '../../../test/render';
import { ProfilesScreen } from './profiles-screen';

const AVATARS = {
  avatars: [
    {
      key: 'cloud-03',
      url: '/api/v1/profiles/avatars/cloud-03.svg',
      category: 'clouds',
      label: 'Sleepy cloud',
    },
    {
      key: 'space-02',
      url: '/api/v1/profiles/avatars/space-02.svg',
      category: 'space',
      label: 'Ringed planet',
    },
    { key: 'kids-01', url: '/api/v1/profiles/avatars/kids-01.svg', category: 'kids', label: 'Paper boat' },
  ],
};

/** Account with Robin, Quinn (PIN 2468) and Pip (kids); selecting a profile makes it current in `me`. */
function setup(options: { me?: Me; profiles?: Profile[] } = {}) {
  const profiles = options.profiles ?? [makeProfile(), lockedProfile(), kidsProfile()];
  const me = options.me ?? makeMe({ profile: null });
  const api = new FakeApi()
    .on('GET', '/profiles', () => profiles)
    .on('GET', '/profiles/avatars', () => AVATARS)
    .on('POST', '/auth/profile', ({ body }) => {
      const { profileId, pin } = body as { profileId: string; pin?: string };
      const profile = profiles.find((p) => p.id === profileId)!;
      if (profile.hasPin && !pin) throw Reply.error(403, 'profile_pin_required');
      if (profile.hasPin && pin !== '2468') throw Reply.error(403, 'invalid_pin');
      result.setMe({ ...me, profile });
      return makeTokens({ ...me, profile });
    });
  const result = renderApp(<ProfilesScreen next={null} />, { me, api });
  return { ...result, api, profiles };
}

describe('ProfilesScreen', () => {
  it('lists the profiles with lock and kids markers', async () => {
    setup();
    expect(await screen.findByRole('heading', { name: 'Who’s watching?' })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Robin' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Quinn, locked' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Pip, kids profile' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add profile' })).toBeInTheDocument();
  });

  it('selects an unlocked profile and opens the streaming app', async () => {
    const { api } = setup();
    await userEvent.click(await screen.findByRole('button', { name: 'Robin' }));
    await waitFor(() => expect(navigation.router.replace).toHaveBeenCalledWith('/browse'));
    expect(api.calls.find((c) => c.path === '/auth/profile')?.body).toEqual({ profileId: IDS.adult });
  });

  it('sends kids profiles to the kids home', async () => {
    setup();
    await userEvent.click(await screen.findByRole('button', { name: 'Pip, kids profile' }));
    await waitFor(() => expect(navigation.router.replace).toHaveBeenCalledWith('/kids'));
  });

  it('asks for the PIN of a locked profile and handles a wrong one', async () => {
    const { api } = setup();
    await userEvent.click(await screen.findByRole('button', { name: 'Quinn, locked' }));
    const dialog = await screen.findByRole('dialog', { name: /profile lock is on/i });
    const pin = within(dialog).getByLabelText(/4-digit pin for quinn/i);
    await waitFor(() => expect(pin).toHaveFocus());
    await userEvent.type(pin, '1111');
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('That PIN is not right.');
    expect(pin).toHaveValue('');
    // Still focused: the next attempt can be typed straight away.
    expect(pin).toHaveFocus();
    await userEvent.keyboard('2468');
    await waitFor(() => expect(navigation.router.replace).toHaveBeenCalledWith('/browse'));
    const attempts = api.calls.filter((c) => c.path === '/auth/profile').map((c) => c.body);
    expect(attempts).toEqual([
      { profileId: IDS.locked, pin: '1111' },
      { profileId: IDS.locked, pin: '2468' },
    ]);
  });

  it('shows the server’s reason when PIN attempts are limited (e.g. the daily cap)', async () => {
    const { api } = setup();
    const daily = 'Too many incorrect PIN attempts today. Try again later, or reset the PIN with the account password.';
    api.on('POST', '/auth/profile', () => {
      throw Reply.error(429, 'rate_limited', daily);
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Quinn, locked' }));
    const dialog = await screen.findByRole('dialog', { name: /profile lock is on/i });
    await userEvent.type(within(dialog).getByLabelText(/4-digit pin for quinn/i), '1111');
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(daily);
  });

  it('adds a profile with an avatar, kids mode and a capped maturity rating', async () => {
    const created: unknown[] = [];
    const { api, profiles } = setup();
    api.on('POST', '/profiles', ({ body }) => {
      created.push(body);
      const profile = makeProfile({
        id: '33333333-3333-4333-8333-333333333339',
        name: 'Sky',
        isKids: true,
        maturityLevel: 7,
      });
      profiles.push(profile);
      return profile;
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Add profile' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a profile' });
    await userEvent.type(within(dialog).getByLabelText('Name'), 'Sky');
    await userEvent.click(await within(dialog).findByRole('radio', { name: /paper boat/i }));
    await userEvent.click(within(dialog).getByRole('switch', { name: 'Kids profile' }));
    expect(within(dialog).getByRole('combobox', { name: /maturity rating/i })).toHaveTextContent(
      'Older kids (7+)',
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add profile' }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Add a profile' })).not.toBeInTheDocument(),
    );
    expect(created).toEqual([{ name: 'Sky', isKids: true, maturityLevel: 7, avatar: 'kids-01' }]);
    expect(await screen.findByText('Profile added')).toBeInTheDocument();
  });

  it('respects the plan’s profile limit', async () => {
    setup({ me: makeMe({ profile: null, entitlements: { maxProfiles: 3 } }) });
    const add = await screen.findByRole('button', { name: 'Add profile (your plan allows 3)' });
    expect(add).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(add);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('edits and deletes a profile in manage mode', async () => {
    const { api, profiles } = setup();
    api.on('PATCH', `/profiles/${IDS.adult}`, ({ body }) => ({ ...profiles[0]!, ...(body as object) }));
    api.on('DELETE', `/profiles/${IDS.adult}`, () => ({ ok: true }));
    await userEvent.click(await screen.findByRole('button', { name: 'Manage profiles' }));
    expect(screen.getByRole('heading', { name: 'Manage profiles' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Edit Robin' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit profile' });
    const name = within(dialog).getByLabelText('Name');
    await userEvent.clear(name);
    await userEvent.type(name, 'Robin A.');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.calls.some((c) => c.method === 'PATCH')).toBe(true));
    expect(api.calls.find((c) => c.method === 'PATCH')?.body).toMatchObject({
      name: 'Robin A.',
      maturityLevel: 18,
      isKids: false,
    });

    await userEvent.click(await screen.findByRole('button', { name: 'Edit Robin A.' }));
    const again = await screen.findByRole('dialog', { name: 'Edit profile' });
    await userEvent.click(within(again).getByRole('button', { name: /delete profile/i }));
    const confirm = await screen.findByRole('dialog', { name: 'Delete Robin A.?' });
    await userEvent.click(within(confirm).getByRole('button', { name: 'Delete profile' }));
    await waitFor(() => expect(api.calls.some((c) => c.method === 'DELETE')).toBe(true));
  });

  it('reports a failed unlock as an error, not as a missing PIN', async () => {
    const { api } = setup();
    let release = () => undefined as void;
    const answered = new Promise<void>((resolve) => (release = resolve));
    api.on('POST', '/auth/profile', async () => {
      await answered;
      throw Reply.error(503, 'internal_error');
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Quinn, locked' }));
    const dialog = await screen.findByRole('dialog', { name: /profile lock is on/i });
    const pin = within(dialog).getByLabelText(/4-digit pin for quinn/i);
    await waitFor(() => expect(pin).toHaveFocus());
    await userEvent.keyboard('2468');
    // While checking, the field is read-only, not disabled: browsers move focus off a disabled field.
    await waitFor(() => expect(pin).toHaveAttribute('aria-busy', 'true'));
    expect(pin).not.toBeDisabled();
    expect(pin).toHaveAttribute('readonly');
    release();
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Something went wrong. Try again.');
    expect(pin).toHaveFocus();
    expect(navigation.router.replace).not.toHaveBeenCalled();
  });

  it('reports nothing for an unlock answered after a sign-out (its tokens are dropped)', async () => {
    const { api, session } = setup();
    let release = () => undefined as void;
    const answered = new Promise<void>((resolve) => (release = resolve));
    api.on('POST', '/auth/profile', async () => {
      await answered;
      return makeTokens(makeMe({ profile: lockedProfile() }));
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Quinn, locked' }));
    const dialog = await screen.findByRole('dialog', { name: /profile lock is on/i });
    const pin = within(dialog).getByLabelText(/4-digit pin for quinn/i);
    await waitFor(() => expect(pin).toHaveFocus());
    await userEvent.keyboard('2468');
    await waitFor(() => expect(pin).toHaveAttribute('aria-busy', 'true'));
    await session.signOut(); // e.g. in another tab
    release();
    await waitFor(() => expect(pin).not.toHaveAttribute('aria-busy', 'true'));
    expect(pin).toHaveValue('');
    expect(within(dialog).getByRole('alert')).toHaveTextContent(/^$/); // no message
    expect(navigation.router.replace).not.toHaveBeenCalled();
    expect((await session.api.http.tokens.get()).accessToken).toBeNull();
  });

  it('selects a profile once even when its tile is clicked twice', async () => {
    const { api, setMe } = setup();
    let release = () => undefined as void;
    const answered = new Promise<void>((resolve) => (release = resolve));
    api.on('POST', '/auth/profile', async () => {
      await answered; // the server is still answering the first click when the second arrives
      setMe(makeMe());
      return makeTokens(makeMe());
    });
    const robin = await screen.findByRole('button', { name: 'Robin' });
    await userEvent.dblClick(robin);
    release();
    await waitFor(() => expect(navigation.router.replace).toHaveBeenCalledWith('/browse'));
    expect(api.calls.filter((c) => c.path === '/auth/profile')).toHaveLength(1);
  });

  it('never offers profile management to a kids profile, even through ?manage=1', async () => {
    const profiles = [makeProfile(), kidsProfile()];
    const api = new FakeApi().on('GET', '/profiles', () => profiles);
    renderApp(<ProfilesScreen next={null} manage />, { me: makeMe({ profile: kidsProfile() }), api });
    expect(await screen.findByRole('heading', { name: 'Who’s watching?' })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Robin' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Edit / })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /add profile/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Manage profiles' })).not.toBeInTheDocument();
  });

  it('never offers profile management to a teen (below 18+) profile either', async () => {
    const profiles = [makeProfile(), teenProfile()];
    const api = new FakeApi().on('GET', '/profiles', () => profiles);
    renderApp(<ProfilesScreen next={null} manage />, { me: makeMe({ profile: teenProfile() }), api });
    expect(await screen.findByRole('heading', { name: 'Who’s watching?' })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Robin' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Edit / })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /add profile/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Manage profiles' })).not.toBeInTheDocument();
  });

  it('keeps the avatar picker controlled from the first pick (no React / Radix warning)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    setup();
    await userEvent.click(await screen.findByRole('button', { name: 'Add profile' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a profile' });
    const boat = await within(dialog).findByRole('radio', { name: /paper boat/i });
    expect(within(dialog).queryByRole('radio', { checked: true })).not.toBeInTheDocument();
    await userEvent.click(boat);
    expect(boat).toBeChecked();
    const messages = [...warn.mock.calls, ...error.mock.calls].map((args) => String(args[0]));
    expect(messages.filter((m) => /uncontrolled|controlled/.test(m))).toEqual([]);
  });

  it('starts every opening of the editor from the saved profile', async () => {
    setup();
    await userEvent.click(await screen.findByRole('button', { name: 'Manage profiles' }));
    await userEvent.click(screen.getByRole('button', { name: 'Edit Robin' }));
    let dialog = await screen.findByRole('dialog', { name: 'Edit profile' });
    await userEvent.type(within(dialog).getByLabelText('Name'), ' (unsaved)');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: 'Edit Robin' }));
    dialog = await screen.findByRole('dialog', { name: 'Edit profile' });
    expect(within(dialog).getByLabelText('Name')).toHaveValue('Robin');
  });

  it('shows the new lock state in the editor right after saving or removing a PIN', async () => {
    const { api, profiles } = setup();
    api.on('PUT', `/profiles/${IDS.adult}/pin`, () => ({ ok: true }));
    api.on('PUT', `/profiles/${IDS.locked}/pin`, () => ({ ok: true }));
    await userEvent.click(await screen.findByRole('button', { name: 'Manage profiles' }));
    await userEvent.click(screen.getByRole('button', { name: 'Edit Robin' }));
    let dialog = await screen.findByRole('dialog', { name: 'Edit profile' });
    expect(within(dialog).getByText('Anyone on this account can open this profile.')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add PIN' }));
    await userEvent.type(within(dialog).getByLabelText('New 4-digit PIN'), '1357');
    await userEvent.type(within(dialog).getByLabelText('Account password'), 'correct horse');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save PIN' }));
    expect(
      await within(dialog).findByText('A 4-digit PIN is needed to open this profile.'),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Change' })).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    // Removing a lock shows up the same way.
    expect(profiles[1]!.hasPin).toBe(true);
    await userEvent.click(screen.getByRole('button', { name: 'Edit Quinn' }));
    dialog = await screen.findByRole('dialog', { name: 'Edit profile' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Change' }));
    await userEvent.type(within(dialog).getByLabelText('Account password'), 'correct horse');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove lock' }));
    expect(
      await within(dialog).findByText('Anyone on this account can open this profile.'),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Add PIN' })).toBeInTheDocument();
  });

  it('continues with the profile already in use without selecting it (or asking its PIN) again', async () => {
    const locked = lockedProfile();
    const { api } = setup({ me: makeMe({ profile: locked }) });
    await userEvent.click(await screen.findByRole('button', { name: 'Quinn, locked' }));
    await waitFor(() => expect(navigation.router.replace).toHaveBeenCalledWith('/browse'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(api.calls.some((c) => c.path === '/auth/profile')).toBe(false);
  });

  it('keeps next when continuing with the profile already in use', async () => {
    const api = new FakeApi().on('GET', '/profiles', () => [makeProfile(), kidsProfile()]);
    renderApp(<ProfilesScreen next="/title/abc?tab=episodes" />, { me: makeMe(), api });
    await userEvent.click(await screen.findByRole('button', { name: 'Robin' }));
    await waitFor(() => expect(navigation.router.replace).toHaveBeenCalledWith('/title/abc?tab=episodes'));
    expect(api.calls.some((c) => c.path === '/auth/profile')).toBe(false);
  });

  it('saves a PIN with Enter without submitting the profile form', async () => {
    const { api } = setup();
    const pins: unknown[] = [];
    api.on('PUT', `/profiles/${IDS.adult}/pin`, ({ body }) => {
      pins.push(body);
      return { ok: true };
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Manage profiles' }));
    await userEvent.click(screen.getByRole('button', { name: 'Edit Robin' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit profile' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add PIN' }));
    await userEvent.type(within(dialog).getByLabelText('New 4-digit PIN'), '1357');
    await userEvent.type(within(dialog).getByLabelText('Account password'), 'correct horse{Enter}');
    await waitFor(() => expect(pins).toEqual([{ pin: '1357', password: 'correct horse' }]));
    expect(api.calls.some((c) => c.method === 'PATCH')).toBe(false);
    expect(await screen.findByText('Profile lock saved')).toBeInTheDocument();
  });

  it('opens the PIN prompt for a quick switch to a locked profile', async () => {
    const profiles = [makeProfile(), lockedProfile()];
    const api = new FakeApi().on('GET', '/profiles', () => profiles);
    renderApp(<ProfilesScreen next={null} selectId={IDS.locked} />, { me: makeMe(), api });
    expect(await screen.findByRole('dialog', { name: /profile lock is on/i })).toBeInTheDocument();
  });
});
