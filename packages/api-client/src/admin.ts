import type { HttpClient } from './http';

/** Client for the `admin` domain (see docs/API.md). Owned by the server `admin` module. */
export class AdminApi {
  constructor(protected readonly http: HttpClient) {}
}
