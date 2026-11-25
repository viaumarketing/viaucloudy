import type { HttpClient } from './http';

/** Client for the `catalog` domain (see docs/API.md). Owned by the server `catalog` module. */
export class CatalogApi {
  constructor(protected readonly http: HttpClient) {}
}
