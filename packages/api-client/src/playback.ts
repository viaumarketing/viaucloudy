import type {
  NextEpisodeResponse,
  OfflineProgressItem,
  OkResponse,
  PlaybackInfo,
  PlaybackProgressRequest,
  PlaybackProgressResponse,
  StartPlaybackInput,
  StopPlaybackRequest,
  StopPlaybackResponse,
  SwitchPlaybackRequest,
} from '@viaucloudy/contracts';
import type { HttpClient } from './http';

/** Options of the playback calls a page may send while it unloads. */
export interface PlaybackRequestOptions {
  /** Browsers: `fetch(…, { keepalive: true })`, so the request survives the page being closed. */
  keepalive?: boolean;
}

/**
 * Client for the `playback` domain (see docs/API.md). Owned by the server `playback` module.
 *
 *   const info = await api.playback.start({ titleId, capabilities });
 *   player.load(api.absolute(info.streamUrl));                // HLS master playlist or the original file
 *   info.subtitleTracks.forEach((t) => t.url && player.addTextTrack(api.absolute(t.url)));
 *   every info.heartbeatIntervalMs: const { stop } = await api.playback.progress(info.sessionId, { positionMs, state });
 *   on exit: const { nextEpisode } = await api.playback.stop(info.sessionId, { positionMs });
 *
 * Errors: 409 `stream_limit_reached` (details: StreamLimitDetails), 403 `maturity_restricted` /
 * `content_not_in_plan` / `subscription_required` / `profile_required`, 503 `transcode_limit_reached`,
 * 415 `unsupported_media`, 410 `stream_ended` (switch on a stopped session). Heartbeats answer `{ ok, stop }`
 * instead of failing when the server ended the stream (`stop.reason`: `killed_by_admin`, `subscription_ended`,
 * `stream_limit_reached`, `transcode_limit_reached`, `replaced`, `timeout` ...).
 */
export class PlaybackApi {
  constructor(protected readonly http: HttpClient) {}

  /** POST /playback/start */
  start(input: StartPlaybackInput): Promise<PlaybackInfo> {
    return this.http.request<PlaybackInfo>('POST', '/playback/start', { body: input });
  }

  /** POST /playback/{sessionId}/progress — heartbeat; honour `stop` when present. */
  progress(
    sessionId: string,
    input: PlaybackProgressRequest,
    options: PlaybackRequestOptions = {},
  ): Promise<PlaybackProgressResponse> {
    return this.http.request<PlaybackProgressResponse>('POST', `/playback/${encodeURIComponent(sessionId)}/progress`, {
      body: input,
      ...(options.keepalive ? { keepalive: true } : {}),
    });
  }

  /**
   * POST /playback/{sessionId}/stop — saves the final position; returns the next episode for autoplay.
   * `keepalive: true` when the page is going away (tab closed, `pagehide`), so the request still reaches the server.
   */
  stop(sessionId: string, input: StopPlaybackRequest, options: PlaybackRequestOptions = {}): Promise<StopPlaybackResponse> {
    return this.http.request<StopPlaybackResponse>('POST', `/playback/${encodeURIComponent(sessionId)}/stop`, {
      body: input,
      ...(options.keepalive ? { keepalive: true } : {}),
    });
  }

  /** POST /playback/{sessionId}/switch — change audio / subtitles / quality; load the returned `streamUrl`. */
  switch(sessionId: string, input: SwitchPlaybackRequest): Promise<PlaybackInfo> {
    return this.http.request<PlaybackInfo>('POST', `/playback/${encodeURIComponent(sessionId)}/switch`, { body: input });
  }

  /** GET /playback/next/{titleId}?episodeId= — without `episodeId`: the profile's "next up" episode. */
  next(titleId: string, episodeId?: string): Promise<NextEpisodeResponse> {
    return this.http.request<NextEpisodeResponse>('GET', `/playback/next/${encodeURIComponent(titleId)}`, { query: { episodeId } });
  }

  /** PUT /playback/progress — upload positions recorded while offline (newest wins on the server). */
  syncOfflineProgress(items: OfflineProgressItem[]): Promise<OkResponse> {
    return this.http.request<OkResponse>('PUT', '/playback/progress', { body: { items } });
  }
}
