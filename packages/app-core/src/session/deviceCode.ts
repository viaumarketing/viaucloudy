import type { ApiClient } from '@viaucloudy/api-client';
import type { DeviceCodeResponse } from '@viaucloudy/contracts';
import { ExternalStore } from '../lib/externalStore';
import { isAbortError, isApiError } from '../lib/errors';
import type { SessionStore } from './store';

export type DeviceCodeState =
  | { status: 'idle' }
  /** Asking the server for a code. */
  | { status: 'requesting' }
  /** Show `code.userCode` + `code.verificationUrl` (or a QR code of `verificationUrlComplete`). */
  | { status: 'pending'; code: DeviceCodeResponse; expiresAt: number; intervalMs: number }
  /** Approved on another device; the session is signed in. */
  | { status: 'approved' }
  /** The code timed out before anyone approved it — offer a new code. */
  | { status: 'expired' }
  /** Someone denied the request on the activation page. */
  | { status: 'denied' }
  | { status: 'error'; error: unknown };

/** RFC 8628 §3.5: after `slow_down` the polling interval grows by 5 seconds. */
export const SLOW_DOWN_STEP_MS = 5_000;

const IDLE: DeviceCodeState = Object.freeze({ status: 'idle' });
const noop = () => undefined;

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * TV "sign in with a code" flow: requests a device code, polls `/auth/device-code/poll` at the server's
 * interval (honouring `slow_down`, tolerating network blips), and completes the session sign-in on approval.
 * `start()` again for a fresh code; `cancel()` stops polling (e.g. when leaving the screen).
 */
export class DeviceCodeSignIn extends ExternalStore<DeviceCodeState> {
  private controller: AbortController | null = null;

  constructor(
    private readonly api: ApiClient,
    private readonly session: SessionStore,
  ) {
    super(IDLE);
  }

  /** Requests a new code (aborting any running flow) and polls until it is approved, denied or expired. */
  async start(): Promise<DeviceCodeState> {
    this.controller?.abort();
    const controller = new AbortController();
    this.controller = controller;
    const { signal } = controller;
    try {
      this.setState({ status: 'requesting' });
      const code = await this.api.auth.requestDeviceCode();
      if (signal.aborted) return this.getSnapshot();
      return await this.poll(code, signal);
    } catch (err) {
      if (signal.aborted || isAbortError(err)) return this.getSnapshot();
      return this.finish(controller, { status: 'error', error: err });
    }
  }

  cancel(): void {
    this.controller?.abort();
    this.controller = null;
    this.setState(IDLE);
  }

  private async poll(code: DeviceCodeResponse, signal: AbortSignal): Promise<DeviceCodeState> {
    const controller = this.controller!;
    const expiresAt = Date.now() + code.expiresIn * 1000;
    let intervalMs = Math.max(1, code.interval) * 1000;
    this.setState({ status: 'pending', code, expiresAt, intervalMs });

    for (;;) {
      await sleep(Math.min(intervalMs, Math.max(0, expiresAt - Date.now())), signal);
      if (Date.now() >= expiresAt) return this.finish(controller, { status: 'expired' });
      try {
        await this.api.auth.pollDeviceCode(code.deviceCode); // stores the tokens
      } catch (err) {
        if (signal.aborted) return this.getSnapshot();
        if (isApiError(err, 'authorization_pending')) continue;
        if (isApiError(err, 'slow_down', 'rate_limited')) {
          intervalMs += SLOW_DOWN_STEP_MS;
          this.setState({ status: 'pending', code, expiresAt, intervalMs });
          continue;
        }
        if (isApiError(err, 'expired_token')) return this.finish(controller, { status: 'expired' });
        if (isApiError(err, 'forbidden')) return this.finish(controller, { status: 'denied' });
        if (isApiError(err) && err.status < 500)
          return this.finish(controller, { status: 'error', error: err });
        // Network error / server hiccup: keep polling until the code expires.
        continue;
      }
      // The code is redeemed and its tokens are stored: finish signing in even when the screen was left
      // meanwhile (the viewer did approve), so the app never ends up half signed in.
      if (signal.aborted) {
        void this.session.completeSignIn().catch(noop);
        return this.getSnapshot();
      }
      // A failing /auth/me is reported (the stored tokens stay valid: `session.bootstrap()` retries).
      await this.session.completeSignIn();
      return this.finish(controller, { status: 'approved' });
    }
  }

  private finish(controller: AbortController, state: DeviceCodeState): DeviceCodeState {
    if (this.controller !== controller) return this.getSnapshot();
    this.controller = null;
    this.setState(state);
    return state;
  }
}
