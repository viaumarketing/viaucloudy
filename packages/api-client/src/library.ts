import type { HttpClient } from './http';

/** Client for the `library` domain (see docs/API.md). Owned by the server `library` module. */
export class LibraryApi {
  constructor(protected readonly http: HttpClient) {}
}
