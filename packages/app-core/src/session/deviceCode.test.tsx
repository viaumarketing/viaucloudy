import { act, renderHook } from '@testing-library/react';
import type { DeviceCodeResponse } from '@viaucloudy/contracts';
import { StrictMode, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiError, deferred, FakeServer, networkFailure } from '../../test/fakeServer';
import { makeMe, makeTokens } from '../../test/fixtures';
import { setup } from '../../test/setup';
import { DeviceCodeSignIn } from './deviceCode';
import { useDeviceCodeSignIn } from './hooks';

const CODE: DeviceCodeResponse = {
  deviceCode: 'secret-device-code',
  userCode: 'BCDF-GH23',
  verificationUrl: 'https://watch.example.test/activate',
  verificationUrlComplete: 'https://watch.example.test/activate?code=BCDF-GH23',
  expiresIn: 60,
  interval: 5,
};

function tvSetup(server: FakeServer) {
  server.on('POST', '/auth/device-code', CODE);
  const ctx = setup({ server, cookie: false, bootstrap: false });
  return { ...ctx, flow: new DeviceCodeSignIn(ctx.api, ctx.session) };
}

/** Lets pending promise callbacks run between fake-timer steps. */
const flush = () => vi.advanceTimersByTimeAsync(0);

describe('DeviceCodeSignIn', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows the code, polls at the interval and signs in on approval', async () => {
    const me = makeMe();
    const server = new FakeServer()
      .once('POST', '/auth/device-code/poll', apiError(400, 'authorization_pending'))
      .once(
        'POST',
        '/auth/device-code/poll',
        makeTokens({ accessToken: 'tv-access', refreshToken: 'tv-refresh' }),
      )
      .on('GET', '/auth/me', me);
    const { flow, session, api } = tvSetup(server);

    const done = flow.start();
    await flush();
    expect(flow.getSnapshot()).toMatchObject({ status: 'pending', code: CODE, intervalMs: 5000 });
    expect(server.callsTo('POST', '/auth/device-code')[0]!.body).toEqual({
      device: { name: 'Test browser', platform: 'web' },
    });

    await vi.advanceTimersByTimeAsync(4_999);
    expect(server.callsTo('POST', '/auth/device-code/poll')).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(server.callsTo('POST', '/auth/device-code/poll')).toHaveLength(1);
    expect(server.callsTo('POST', '/auth/device-code/poll')[0]!.body).toEqual({
      deviceCode: 'secret-device-code',
    });

    await vi.advanceTimersByTimeAsync(5_000);
    await expect(done).resolves.toEqual({ status: 'approved' });
    expect(session.getSnapshot()).toEqual({ status: 'signedIn', me });
    expect(await api.http.tokens.get()).toEqual({ accessToken: 'tv-access', refreshToken: 'tv-refresh' });
  });

  it('adds 5 s to the interval after slow_down and keeps polling through network errors', async () => {
    const server = new FakeServer()
      .once('POST', '/auth/device-code/poll', apiError(400, 'slow_down'))
      .once('POST', '/auth/device-code/poll', networkFailure)
      .once('POST', '/auth/device-code/poll', makeTokens())
      .on('GET', '/auth/me', makeMe());
    const { flow } = tvSetup(server);
    const done = flow.start();

    await vi.advanceTimersByTimeAsync(5_000);
    expect(flow.getSnapshot()).toMatchObject({ status: 'pending', intervalMs: 10_000 });
    await vi.advanceTimersByTimeAsync(9_999);
    expect(server.callsTo('POST', '/auth/device-code/poll')).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1); // network failure → keep going
    expect(server.callsTo('POST', '/auth/device-code/poll')).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(done).resolves.toEqual({ status: 'approved' });
  });

  it('expires at the deadline without another poll', async () => {
    const server = new FakeServer().on(
      'POST',
      '/auth/device-code/poll',
      apiError(400, 'authorization_pending'),
    );
    const { flow } = tvSetup(server);
    const done = flow.start();
    await vi.advanceTimersByTimeAsync(60_000);
    await expect(done).resolves.toEqual({ status: 'expired' });
    // 60 s / 5 s interval: polls at 5 … 55 s, then the deadline.
    expect(server.callsTo('POST', '/auth/device-code/poll')).toHaveLength(11);
  });

  it('maps expired_token and forbidden (denied)', async () => {
    const expired = tvSetup(
      new FakeServer().on('POST', '/auth/device-code/poll', apiError(400, 'expired_token')),
    );
    const a = expired.flow.start();
    await vi.advanceTimersByTimeAsync(5_000);
    await expect(a).resolves.toEqual({ status: 'expired' });

    const denied = tvSetup(new FakeServer().on('POST', '/auth/device-code/poll', apiError(400, 'forbidden')));
    const b = denied.flow.start();
    await vi.advanceTimersByTimeAsync(5_000);
    await expect(b).resolves.toEqual({ status: 'denied' });
  });

  it('cancel() stops polling; start() again requests a fresh code', async () => {
    const server = new FakeServer().on(
      'POST',
      '/auth/device-code/poll',
      apiError(400, 'authorization_pending'),
    );
    const { flow } = tvSetup(server);
    void flow.start();
    await vi.advanceTimersByTimeAsync(5_000);
    flow.cancel();
    expect(flow.getSnapshot()).toEqual({ status: 'idle' });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(server.callsTo('POST', '/auth/device-code/poll')).toHaveLength(1);

    void flow.start();
    await flush();
    expect(flow.getSnapshot().status).toBe('pending');
    expect(server.callsTo('POST', '/auth/device-code')).toHaveLength(2);
  });

  it('an approval that lands after cancel() still completes the sign-in (the code is redeemed)', async () => {
    const poll = deferred<unknown>();
    const me = makeMe();
    const server = new FakeServer()
      .on('POST', '/auth/device-code/poll', () => poll.promise)
      .on('GET', '/auth/me', me);
    const { flow, session } = tvSetup(server);
    void flow.start();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(server.callsTo('POST', '/auth/device-code/poll')).toHaveLength(1);

    flow.cancel(); // the viewer leaves the screen while the poll is in flight …
    poll.resolve(makeTokens({ accessToken: 'tv-access', refreshToken: 'tv-refresh' })); // … that was approved
    await flush();
    await flush();
    expect(session.getSnapshot()).toEqual({ status: 'signedIn', me });
    expect(flow.getSnapshot()).toEqual({ status: 'idle' });
  });

  it('reports a failing code request', async () => {
    const server = new FakeServer();
    server.on('POST', '/auth/device-code', apiError(429, 'rate_limited'));
    const ctx = setup({ server, cookie: false, bootstrap: false });
    const flow = new DeviceCodeSignIn(ctx.api, ctx.session);
    const state = await flow.start();
    expect(state).toMatchObject({ status: 'error', error: { code: 'rate_limited' } });
  });

  it('useDeviceCodeSignIn starts on mount and stops polling on unmount', async () => {
    const server = new FakeServer().on(
      'POST',
      '/auth/device-code/poll',
      apiError(400, 'authorization_pending'),
    );
    server.on('POST', '/auth/device-code', CODE);
    const { wrapper } = setup({ server, cookie: false, bootstrap: false });
    const { result, unmount } = renderHook(() => useDeviceCodeSignIn(), { wrapper });
    await act(flush);
    expect(result.current.state).toMatchObject({ status: 'pending', code: { userCode: 'BCDF-GH23' } });
    unmount();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(server.callsTo('POST', '/auth/device-code/poll')).toHaveLength(0);
  });

  it('useDeviceCodeSignIn requests a single code under StrictMode', async () => {
    const server = new FakeServer()
      .on('POST', '/auth/device-code', CODE)
      .on('POST', '/auth/device-code/poll', apiError(400, 'authorization_pending'));
    const { wrapper } = setup({ server, cookie: false, bootstrap: false });
    const strict = ({ children }: { children?: ReactNode }) => (
      <StrictMode>{wrapper({ children })}</StrictMode>
    );
    const { result } = renderHook(() => useDeviceCodeSignIn(), { wrapper: strict });
    await act(flush);
    expect(result.current.state.status).toBe('pending');
    expect(server.callsTo('POST', '/auth/device-code')).toHaveLength(1);
  });
});
