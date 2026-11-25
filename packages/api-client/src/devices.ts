import type { HttpClient } from './http';

/** Client for the `devices` domain (see docs/API.md). Owned by the server `devices` module. */
export class DevicesApi {
  constructor(protected readonly http: HttpClient) {}
}
