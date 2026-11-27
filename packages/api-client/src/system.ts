import { HealthStatus, type LegalInfo, type SystemInfo } from '@viaucloudy/contracts';
import { ApiError, type HttpClient } from './http';

/** Client for the `system` domain (see docs/API.md). Owned by the server `system` module. */
export class SystemApi {
  constructor(protected readonly http: HttpClient) {}

  /**
   * GET /health — the server's `HealthStatus`, also while it is degraded: the 503 the server answers when its
   * database is unreachable resolves with `status: 'degraded'`. Rejects with `ApiError` for anything else (e.g. a
   * 502/503 from a reverse proxy whose upstream is down) and on network errors.
   */
  async health(): Promise<HealthStatus> {
    try {
      return await this.http.request<HealthStatus>('GET', '/health', { auth: false });
    } catch (err) {
      if (err instanceof ApiError && err.status === 503) {
        const report = HealthStatus.safeParse(err.body);
        // A 503 claiming `status: 'ok'` is not the server's degraded report: keep it an error.
        if (report.success && report.data.status === 'degraded') return report.data;
      }
      throw err;
    }
  }

  /** GET /system/info — public bootstrap info (server name, setup state, billing/metadata availability). */
  info(): Promise<SystemInfo> {
    return this.http.request<SystemInfo>('GET', '/system/info', { auth: false });
  }

  /** GET /system/legal — the operator's Terms of Use / Privacy Policy (Markdown and/or links) and contact details. */
  legal(): Promise<LegalInfo> {
    return this.http.request<LegalInfo>('GET', '/system/legal', { auth: false });
  }
}
