import type { Device, OkResponse } from '@viaucloudy/contracts';
import type { HttpClient } from './http';

/** Client for the `devices` domain (see docs/API.md). Owned by the server `devices` module. */
export class DevicesApi {
  constructor(protected readonly http: HttpClient) {}

  /** GET /devices — signed-in devices; `current` marks this one. */
  list(): Promise<Device[]> {
    return this.http.request<Device[]>('GET', '/devices');
  }

  /** DELETE /devices/{id} — sign that device out (its sessions and streams end immediately). */
  revoke(id: string): Promise<OkResponse> {
    return this.http.request<OkResponse>('DELETE', `/devices/${encodeURIComponent(id)}`);
  }

  /** POST /devices/sign-out-all — sign out every device except this one. */
  signOutAll(): Promise<OkResponse> {
    return this.http.request<OkResponse>('POST', '/devices/sign-out-all');
  }
}
