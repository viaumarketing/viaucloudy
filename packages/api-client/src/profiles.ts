import type { HttpClient } from './http';

/** Client for the `profiles` domain (see docs/API.md). Owned by the server `profiles` module. */
export class ProfilesApi {
  constructor(protected readonly http: HttpClient) {}
}
