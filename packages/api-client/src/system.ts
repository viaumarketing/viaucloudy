import type { HttpClient } from './http';

/** Client for the `system` domain (see docs/API.md). Owned by the server `system` module. */
export class SystemApi {
  constructor(protected readonly http: HttpClient) {}
}
