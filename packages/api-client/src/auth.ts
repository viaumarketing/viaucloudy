import type {
  AuthTokens,
  ChangePasswordRequest,
  DeviceCodeApproveRequest,
  DeviceCodeInfo,
  DeviceCodeResponse,
  DeviceInfo,
  ErrorCode,
  ForgotPasswordRequest,
  LoginRequest,
  Me,
  MeUser,
  OkResponse,
  RegisterRequest,
  ResetPasswordRequest,
  SelectProfileRequest,
  UpdateAccountRequest,
} from '@viaucloudy/contracts';
import { ApiError, type HttpClient } from './http';

/** `device` defaults to the client's configured identity (platform, device name, app version). */
type WithOptionalDevice<T extends { device: DeviceInfo }> = Omit<T, 'device'> & { device?: DeviceInfo };

const PENDING: ErrorCode = 'authorization_pending';
const SLOW_DOWN: ErrorCode = 'slow_down';
const EXPIRED: ErrorCode = 'expired_token';
/** RFC 8628: after `slow_down` the client must add 5 seconds to its polling interval. */
const SLOW_DOWN_STEP_MS = 5_000;

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason ?? new Error('Aborted'));
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal!.reason ?? new Error('Aborted'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Client for the `auth` domain (see docs/API.md). Owned by the server `auth` module.
 * Methods that return `AuthTokens` also persist them in the client's token store.
 */
export class AuthApi {
  constructor(protected readonly http: HttpClient) {}

  private device(device?: DeviceInfo): DeviceInfo {
    if (device) return device;
    const { platform, deviceName, appVersion } = this.http.identity;
    return { name: deviceName, platform, ...(appVersion ? { appVersion } : {}) };
  }

  private async keep(tokens: AuthTokens): Promise<AuthTokens> {
    await this.http.storeTokens(tokens);
    return tokens;
  }

  /** POST /auth/register — the first account on a server becomes its owner. */
  async register(input: WithOptionalDevice<RegisterRequest>): Promise<AuthTokens> {
    const body: RegisterRequest = { ...input, device: this.device(input.device) };
    return this.keep(await this.http.request<AuthTokens>('POST', '/auth/register', { body, auth: false }));
  }

  /** POST /auth/login */
  async login(input: WithOptionalDevice<LoginRequest>): Promise<AuthTokens> {
    const body: LoginRequest = { ...input, device: this.device(input.device) };
    return this.keep(await this.http.request<AuthTokens>('POST', '/auth/login', { body, auth: false }));
  }

  /**
   * POST /auth/refresh — rotates the refresh token. Uses the given token, else the stored one, else (web) the
   * httpOnly cookie. Normally not needed: the HTTP layer refreshes transparently on 401.
   */
  async refresh(refreshToken?: string): Promise<AuthTokens> {
    const token = refreshToken ?? (await this.http.tokens.get()).refreshToken ?? undefined;
    const body = token ? { refreshToken: token } : {};
    return this.keep(await this.http.request<AuthTokens>('POST', '/auth/refresh', { body, auth: false }));
  }

  /** POST /auth/logout — revokes this device's session; local tokens are cleared even if the call fails. */
  async logout(): Promise<OkResponse> {
    try {
      return await this.http.request<OkResponse>('POST', '/auth/logout', { body: {} });
    } finally {
      await this.http.clearTokens();
    }
  }

  /** GET /auth/me */
  me(): Promise<Me> {
    return this.http.request<Me>('GET', '/auth/me');
  }

  /**
   * POST /auth/profile — select the active profile ("Who's watching?"); `pin` for locked profiles. `store: false`
   * resolves the tokens without storing them, for a caller that stores them only if nothing newer happened while the
   * answer was on its way (app-core's `SessionStore.selectProfile`: no sign-out, sign-in or other selection).
   */
  async selectProfile(input: SelectProfileRequest, options: { store?: boolean } = {}): Promise<AuthTokens> {
    const tokens = await this.http.request<AuthTokens>('POST', '/auth/profile', { body: input });
    return options.store === false ? tokens : this.keep(tokens);
  }

  /** POST /auth/password/forgot — always resolves `{ ok: true }` (no account enumeration). */
  forgotPassword(input: ForgotPasswordRequest): Promise<OkResponse> {
    return this.http.request<OkResponse>('POST', '/auth/password/forgot', { body: input, auth: false });
  }

  /** POST /auth/password/reset — `token` comes from the emailed link; signs out every device. */
  resetPassword(input: ResetPasswordRequest): Promise<OkResponse> {
    return this.http.request<OkResponse>('POST', '/auth/password/reset', { body: input, auth: false });
  }

  /** POST /auth/password/change — signs out every other device. */
  changePassword(input: ChangePasswordRequest): Promise<OkResponse> {
    return this.http.request<OkResponse>('POST', '/auth/password/change', { body: input });
  }

  /** PATCH /auth/account — `currentPassword` is required when changing the email. */
  updateAccount(input: UpdateAccountRequest): Promise<MeUser> {
    return this.http.request<MeUser>('PATCH', '/auth/account', { body: input });
  }

  /** POST /auth/device-code — TV: start sign-in by code. Show `userCode` + `verificationUrl` (or a QR code). */
  requestDeviceCode(device?: DeviceInfo): Promise<DeviceCodeResponse> {
    return this.http.request<DeviceCodeResponse>('POST', '/auth/device-code', {
      body: { device: this.device(device) },
      auth: false,
    });
  }

  /**
   * POST /auth/device-code/poll — TV: one poll. Rejects with `ApiError` codes `authorization_pending`,
   * `slow_down`, `expired_token` or `forbidden` until approved; then resolves (and stores) the tokens.
   */
  async pollDeviceCode(deviceCode: string): Promise<AuthTokens> {
    return this.keep(
      await this.http.request<AuthTokens>('POST', '/auth/device-code/poll', { body: { deviceCode }, auth: false }),
    );
  }

  /**
   * TV: polls until the code is approved, honouring `interval` and `slow_down`. Rejects on denial
   * (`forbidden`), expiry (`expired_token`) or when `signal` aborts (e.g. the user requested a new code).
   */
  async waitForDeviceApproval(
    code: Pick<DeviceCodeResponse, 'deviceCode' | 'interval' | 'expiresIn'>,
    opts: { signal?: AbortSignal } = {},
  ): Promise<AuthTokens> {
    let intervalMs = code.interval * 1000;
    const deadline = Date.now() + code.expiresIn * 1000;
    while (Date.now() < deadline) {
      await sleep(intervalMs, opts.signal);
      try {
        return await this.pollDeviceCode(code.deviceCode);
      } catch (err) {
        if (err instanceof ApiError && err.code === PENDING) continue;
        if (err instanceof ApiError && err.code === SLOW_DOWN) {
          intervalMs += SLOW_DOWN_STEP_MS;
          continue;
        }
        throw err;
      }
    }
    throw new ApiError(400, EXPIRED, 'The sign-in code expired');
  }

  /** GET /auth/device-code/{userCode} — activation page: what is asking to sign in. 403 from a kids profile session. */
  getDeviceCode(userCode: string): Promise<DeviceCodeInfo> {
    return this.http.request<DeviceCodeInfo>('GET', `/auth/device-code/${encodeURIComponent(userCode)}`);
  }

  /** POST /auth/device-code/approve — activation page: approve (or deny with `approve: false`). 403 from a kids session. */
  approveDeviceCode(input: DeviceCodeApproveRequest): Promise<OkResponse> {
    return this.http.request<OkResponse>('POST', '/auth/device-code/approve', { body: input });
  }
}
