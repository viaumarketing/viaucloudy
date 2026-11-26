import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Me, Profile } from '@viaucloudy/contracts';
import { describe, expect, it } from 'vitest';
import { FakeApi, Reply } from '../../../test/fake-api';
import { IDS, kidsProfile, lockedProfile, makeMe, makeProfile, makeTokens } from '../../../test/fixtures';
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
    await userEvent.type(pin, '2468');
    await waitFor(() => expect(navigation.router.replace).toHaveBeenCalledWith('/browse'));
    const attempts = api.calls.filter((c) => c.path === '/auth/profile').map((c) => c.body);
    expect(attempts).toEqual([
      { profileId: IDS.locked, pin: '1111' },
      { profileId: IDS.locked, pin: '2468' },
    ]);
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

  it('opens the PIN prompt for a quick switch to a locked profile', async () => {
    const profiles = [makeProfile(), lockedProfile()];
    const api = new FakeApi().on('GET', '/profiles', () => profiles);
    renderApp(<ProfilesScreen next={null} selectId={IDS.locked} />, { me: makeMe(), api });
    expect(await screen.findByRole('dialog', { name: /profile lock is on/i })).toBeInTheDocument();
  });
});
