import type { HealthStatus, SystemInfo } from '@viaucloudy/contracts';
import type { HttpClient } from './http';

/** Client for the `system` domain (see docs/API.md). Owned by the server `system` module. */
export class SystemApi {
  constructor(protected readonly http: HttpClient) {}

  /** GET /health — rejects with `ApiError` (status 503) while the server's database is unreachable. */
  health(): Promise<HealthStatus> {
    return this.http.request<HealthStatus>('GET', '/health', { auth: false });
  }

  /** GET /system/info — public bootstrap info (server name, setup state, billing/metadata availability). */
  info(): Promise<SystemInfo> {
    return this.http.request<SystemInfo>('GET', '/system/info', { auth: false });
  }
}
