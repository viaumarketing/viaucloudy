import type { HttpClient } from './http';

/** Client for the `metadata` domain (see docs/API.md). Owned by the server `metadata` module. */
export class MetadataApi {
  constructor(protected readonly http: HttpClient) {}
}
