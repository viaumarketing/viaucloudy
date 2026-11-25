import type { HttpClient } from './http';

/** Client for the `billing` domain (see docs/API.md). Owned by the server `billing` module. */
export class BillingApi {
  constructor(protected readonly http: HttpClient) {}
}
