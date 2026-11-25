import type { HttpClient } from './http';

/** Client for the `playback` domain (see docs/API.md). Owned by the server `playback` module. */
export class PlaybackApi {
  constructor(protected readonly http: HttpClient) {}
}
