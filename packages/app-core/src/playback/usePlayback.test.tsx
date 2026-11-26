import { act, renderHook, waitFor } from '@testing-library/react';
import { StrictMode, useEffect, type ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { FakeAdapter } from '../../test/fakeAdapter';
import { FakeServer } from '../../test/fakeServer';
import { IDS, makeHome, makeMe, makePlaybackInfo, makeProfile } from '../../test/fixtures';
import { setup } from '../../test/setup';
import { buildCapabilities } from '../capabilities/build';
import { queryKeys } from '../query/keys';
import { useSession } from '../session/hooks';
import { usePlayback } from './usePlayback';

const CAPS = buildCapabilities('web');

function server() {
  return new FakeServer()
    .on('POST', '/playback/start', makePlaybackInfo())
    .on('POST', '/playback/:id/progress', { ok: true })
    .on('POST', '/playback/:id/stop', { ok: true, nextEpisode: null })
    .on('GET', '/playback/next/:id', null);
}

async function signedIn(me = makeMe()) {
  const ctx = setup({ server: server(), me });
  const view = renderHook(() => useSession(), { wrapper: ctx.wrapper });
  await waitFor(() => expect(view.result.current.isSignedIn).toBe(true));
  view.unmount();
  return ctx;
}

describe('usePlayback', () => {
  it('plays through the adapter, follows the profile’s autoplay setting and stops on unmount', async () => {
    const ctx = await signedIn(makeMe({ profile: makeProfile({ autoplayNextEpisode: false }) }));
    ctx.queryClient.setQueryData(queryKeys.profile.home(IDS.adult), makeHome());
    const adapter = new FakeAdapter();
    const { result, unmount } = renderHook(() => usePlayback({ adapter, capabilities: CAPS }), {
      wrapper: ctx.wrapper,
    });

    await act(() => result.current.controller.start({ titleId: IDS.show, episodeId: IDS.ep1 }));
    expect(result.current.state.status).toBe('playing');
    act(() => adapter.tick(1_710_000));
    expect(result.current.state.upNext).toMatchObject({ countdownMs: null });

    unmount();
    await waitFor(() => expect(ctx.server.callsTo('POST', `/playback/${IDS.session1}/stop`)).toHaveLength(1));
    expect(ctx.server.callsTo('POST', `/playback/${IDS.session1}/stop`)[0]!.body).toEqual({
      positionMs: 1_710_000,
    });
    // Continue Watching / title progress are refreshed once the final position is saved.
    await waitFor(() =>
      expect(ctx.queryClient.getQueryState(queryKeys.profile.home(IDS.adult))?.isInvalidated).toBe(true),
    );
    expect(adapter.listenerCount).toBe(0);
  });

  it('works with an effect-driven start under StrictMode (one live session)', async () => {
    const ctx = await signedIn();
    const adapter = new FakeAdapter();
    const strict = ({ children }: { children?: ReactNode }) => (
      <StrictMode>{ctx.wrapper({ children })}</StrictMode>
    );
    const { result } = renderHook(
      () => {
        const playback = usePlayback({ adapter, capabilities: CAPS });
        const { controller } = playback;
        useEffect(() => {
          void controller.start({ titleId: IDS.show, episodeId: IDS.ep1 });
        }, [controller]);
        return playback;
      },
      { wrapper: strict },
    );
    await waitFor(() => expect(result.current.state.status).toBe('playing'));
    const starts = ctx.server.callsTo('POST', '/playback/start').length;
    const stops = ctx.server.calls.filter((c) => c.path.endsWith('/stop')).length;
    // Every session but the live one was stopped again.
    expect(starts - stops).toBe(1);
    expect(adapter.listenerCount).toBe(1);
  });

  it('waits for the adapter to mount', async () => {
    const ctx = await signedIn();
    const adapter = new FakeAdapter();
    const { result, rerender } = renderHook(
      ({ a }: { a: FakeAdapter | null }) => usePlayback({ adapter: a, capabilities: CAPS }),
      {
        wrapper: ctx.wrapper,
        initialProps: { a: null as FakeAdapter | null },
      },
    );
    await act(() => result.current.controller.start({ titleId: IDS.show }));
    expect(result.current.state.status).toBe('loading');
    rerender({ a: adapter });
    await waitFor(() => expect(result.current.state.status).toBe('playing'));
    expect(adapter.loads).toHaveLength(1);
  });
});
