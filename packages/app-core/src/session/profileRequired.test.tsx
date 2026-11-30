import { renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { apiError, FakeServer } from '../../test/fakeServer';
import { makeMe } from '../../test/fixtures';
import { setup } from '../../test/setup';
import type { PlaybackError } from '../playback/errors';
import { useHome } from '../query/catalog';
import { queryKeys } from '../query/keys';
import { useSession } from './hooks';
import { bindProfileRequired, isProfileRequiredError, leaveProfileOnProfileRequired } from './profileRequired';

const playerError: PlaybackError = { code: 'profile_required', message: 'Choose a profile', retryable: false };

describe('profile_required', () => {
  it('goes back to “Who’s watching?” when a catalog call answers profile_required (PIN set on another device)', async () => {
    const server = new FakeServer().on('GET', '/catalog/home', apiError(403, 'profile_required'));
    const ctx = setup({ server, me: makeMe() });
    const unbind = bindProfileRequired(ctx.session, ctx.queryClient);
    ctx.queryClient.setQueryData(queryKeys.account.profiles(), []);
    const view = renderHook(() => ({ session: useSession(), home: useHome() }), { wrapper: ctx.wrapper });
    await waitFor(() => expect(view.result.current.session.needsProfile).toBe(true));
    expect(view.result.current.session.isSignedIn).toBe(true);
    // The profile list is reloaded (it shows the new lock).
    expect(ctx.queryClient.getQueryState(queryKeys.account.profiles())?.isInvalidated).toBe(true);
    unbind();
  });

  it('recognises player errors too, and leaves other errors and profile-less sessions alone', async () => {
    const ctx = setup({ me: makeMe() });
    await ctx.session.bootstrap();
    expect(isProfileRequiredError(playerError)).toBe(true);
    expect(leaveProfileOnProfileRequired(ctx.session, new Error('offline'))).toBe(false);
    expect(ctx.session.getSnapshot()).toMatchObject({ status: 'signedIn', me: { profile: { name: expect.any(String) } } });
    expect(leaveProfileOnProfileRequired(ctx.session, playerError)).toBe(true);
    expect(ctx.session.getSnapshot()).toMatchObject({ status: 'signedIn', me: { profile: null } });
    // Already without a profile: nothing to do.
    expect(leaveProfileOnProfileRequired(ctx.session, playerError)).toBe(false);
  });
});
