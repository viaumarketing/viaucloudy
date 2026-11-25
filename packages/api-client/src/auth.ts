import type { HttpClient } from './http';

/** Client for the `auth` domain (see docs/API.md). Owned by the server `auth` module. */
export class AuthApi {
  constructor(protected readonly http: HttpClient) {}
}
