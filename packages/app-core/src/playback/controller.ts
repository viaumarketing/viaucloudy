import type { ApiClient } from '@viaucloudy/api-client';
import {
  MAX_MEDIA_MS,
  QUALITY_ORDER,
  PLAYBACK_HEARTBEAT_INTERVAL_MS,
  type ClientCapabilitiesInput,
  type NextEpisode,
  type PlaybackInfo,
  type PlaybackState,
  type PlaybackSubtitleTrack,
  type Quality,
  type StartPlaybackInput,
  type StopPlaybackResponse,
  type SubtitleSelection,
  type SwitchPlaybackRequest,
} from '@viaucloudy/contracts';
import { ExternalStore } from '../lib/externalStore';
import { isApiError } from '../lib/errors';
import type { PlayerAdapter, PlayerEvent, VisibilitySource } from './adapter';
import { mapPlaybackError, playbackErrorFromStopReason, playerError, type PlaybackError } from './errors';

export interface PlayRequest {
  titleId: string;
  /** Shows: the episode. Omitted → the profile's "next up" episode. */
  episodeId?: string | null;
  /** Omitted → the server resumes from the profile's progress (unless completed), else 0. */
  startPositionMs?: number;
  /** "Play from beginning" instead of resuming. */
  fromBeginning?: boolean;
  mediaFileId?: string;
  audioStreamIndex?: number;
  /** `null` = subtitles off; omitted = profile preference. */
  subtitle?: SubtitleSelection | null;
  /** Viewer quality cap (never above the plan's). */
  maxQuality?: Quality;
}

export type PlaybackStatus =
  | 'idle'
  /** POST /playback/start in flight. */
  | 'starting'
  /** Session started; the player is loading the stream (or no adapter is attached yet). */
  | 'loading'
  | 'playing'
  | 'paused'
  | 'buffering'
  /** Reached the end without autoplaying the next episode (`upNext` may offer it). */
  | 'ended'
  | 'error';

export interface UpNext {
  episode: NextEpisode;
  /** Remaining autoplay countdown (ms); null = no countdown (autoplay off) — show a "Next episode" button. */
  countdownMs: number | null;
}

export interface PlaybackSnapshot {
  status: PlaybackStatus;
  request: PlayRequest | null;
  info: PlaybackInfo | null;
  positionMs: number;
  durationMs: number;
  selectedAudioIndex: number | null;
  selectedSubtitleId: string | null;
  /** Inside the intro markers: show "Skip intro". */
  canSkipIntro: boolean;
  /** Inside the credits (episodes without a marker: the last `creditsFallbackMs`): "Skip credits" / up next. */
  inCredits: boolean;
  nextEpisode: NextEpisode | null;
  upNext: UpNext | null;
  /** A track / quality switch is in flight. */
  switching: boolean;
  /** Why the last track / quality switch failed (playback continued on the previous stream); null after success. */
  switchError: PlaybackError | null;
  error: PlaybackError | null;
  /**
   * Set when playback kept stalling and the quality was lowered automatically (show a short notice, e.g.
   * "Lowered to 1080p to stop buffering"); null otherwise.
   */
  autoQuality: { from: Quality; to: Quality } | null;
}

export interface EndedSession {
  sessionId: string;
  titleId: string;
  episodeId: string | null;
  positionMs: number;
}

export interface StopOptions {
  /** Send the stop with `fetch(…, { keepalive: true })` (browsers): it outlives a page that is unloading. */
  keepalive?: boolean;
}

export interface TrackChange {
  audioStreamIndex?: number;
  subtitle?: SubtitleSelection | null;
  maxQuality?: Quality;
}

export interface PlaybackControllerOptions {
  api: ApiClient;
  /** `buildCapabilities(platform)` / `detectWebCapabilities()`; a function is evaluated per start. */
  capabilities: ClientCapabilitiesInput | (() => ClientCapabilitiesInput);
  /** The profile's `autoplayNextEpisode` (default true). */
  autoplayNextEpisode?: boolean;
  /** Length of the autoplay countdown shown at the credits (default 10 s). */
  autoplayCountdownMs?: number;
  /** Episodes without a credits marker show "Next episode" this long before the end (default 20 s). */
  creditsFallbackMs?: number;
  /** Refresh the next episode (GET /playback/next) this long before the credits (default 30 s). */
  nextEpisodePrefetchMs?: number;
  /** Start playing once loaded (default true). */
  autoPlay?: boolean;
  /** Autoplay moved on to another episode — e.g. replace the URL (without remounting the player). */
  onEpisodeChange?: (episode: NextEpisode) => void;
  /** A session ended and its progress was saved (refresh Continue Watching etc.). */
  onSessionEnd?: (ended: EndedSession) => void;
  /** The server or the player ended playback with an error. */
  onError?: (error: PlaybackError) => void;
  /**
   * Lower the quality one step when playback keeps stalling (default true): the next lower quality usually means
   * a smaller, converted stream instead of the original file, which a slow or busy network can keep up with.
   * Never after the viewer picked a quality themselves.
   */
  autoQuality?: boolean;
  /** Clock for stall detection (tests). Default `Date.now`. */
  now?: () => number;
}

/** Stalls within this window count towards an automatic quality step-down. */
export const STALL_WINDOW_MS = 120_000;
/** This many stalls within `STALL_WINDOW_MS` lower the quality. */
export const STALLS_BEFORE_STEP_DOWN = 3;
/** A single stall this long lowers the quality right away. */
export const LONG_STALL_MS = 8_000;
/** Buffering this soon after a load or seek is expected (filling the buffer), not a stall. */
export const STALL_GRACE_MS = 4_000;
/** Minimum time between two automatic step-downs (the new stream needs a moment to fill its buffer). */
export const AUTO_STEP_COOLDOWN_MS = 30_000;

export const DEFAULT_AUTOPLAY_COUNTDOWN_MS = 10_000;
export const DEFAULT_CREDITS_FALLBACK_MS = 20_000;
export const DEFAULT_NEXT_PREFETCH_MS = 30_000;
const COUNTDOWN_TICK_MS = 250;

const IDLE: PlaybackSnapshot = Object.freeze({
  status: 'idle',
  request: null,
  info: null,
  positionMs: 0,
  durationMs: 0,
  selectedAudioIndex: null,
  selectedSubtitleId: null,
  canSkipIntro: false,
  inCredits: false,
  nextEpisode: null,
  upNext: null,
  switching: false,
  switchError: null,
  error: null,
  autoQuality: null,
}) as PlaybackSnapshot;

const ACTIVE: ReadonlySet<PlaybackStatus> = new Set([
  'starting',
  'loading',
  'playing',
  'paused',
  'buffering',
]);
const PLAYER_DRIVEN: ReadonlySet<PlaybackStatus> = new Set(['loading', 'playing', 'paused', 'buffering']);

const noop = () => undefined;

export const clampPositionMs = (value: number): number =>
  Number.isFinite(value) ? Math.max(0, Math.min(MAX_MEDIA_MS, Math.round(value))) : 0;

/** A stream URL without its `token` parameter: a new token alone does not need a reload. */
export function streamIdentity(url: string): string {
  const [path, query = ''] = url.split('?', 2) as [string, string?];
  const params = query.split('&').filter((p) => p && !p.startsWith('token='));
  return params.length ? `${path}?${params.join('&')}` : path;
}

const sameTarget = (a: PlayRequest, b: PlayRequest) =>
  a.titleId === b.titleId && (a.episodeId ?? null) === (b.episodeId ?? null);

/**
 * Drives one player through the ViauCloudy playback API, independent of UI framework and player:
 * start (with device capabilities) → load into the `PlayerAdapter` → heartbeats every `heartbeatIntervalMs`
 * and on pause / seek / backgrounding → stop with the final position. Also: audio / subtitle / quality
 * switches, skip intro/credits, next-episode prefetch + autoplay countdown, and server stop instructions.
 * Observe it with `subscribe` / `getSnapshot` (`usePlayback` does that for React).
 */
export class PlaybackController extends ExternalStore<PlaybackSnapshot> {
  private options: PlaybackControllerOptions;
  private adapter: PlayerAdapter | null = null;
  private unsubscribeAdapter: () => void = noop;
  /** The adapter the current stream was loaded into (positions are read from it only then). */
  private loadedInto: PlayerAdapter | null = null;
  private sessionId: string | null = null;
  /** Bumped by every start / stop: async results of an older generation are dropped. */
  private generation = 0;
  private startPromise: Promise<void> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private countdownTimer: ReturnType<typeof setInterval> | null = null;
  /** The heartbeat in flight; `queued` → send another one right after it. */
  private heartbeat: { sessionId: string; queued: boolean } | null = null;
  /** Bumped by every `adapter.load()`: the result of a superseded load is ignored. */
  private loadSeq = 0;
  /**
   * Set while the adapter loads a stream: its position and transitional events (the old stream pausing, the
   * clock jumping to 0) do not describe the session then, so the last known position is used instead.
   */
  private loading = false;
  /** Track / quality switches run one at a time, in order (the server applies them in sequence). */
  private switchQueue: Promise<unknown> = Promise.resolve();
  private pendingSwitches = 0;
  private prefetchedNext = false;
  /** "Watch credits": hide up-next (and skip autoplay) until the viewer seeks back before the credits. */
  private upNextDismissed = false;
  /** Subtitle chosen client-side (side-loaded VTT) since the last server response; undefined = none. */
  private localSubtitle: SubtitleSelection | null | undefined = undefined;
  /** Bumped by every client-side subtitle choice (a switch response must not undo one made meanwhile). */
  private localSubtitleSeq = 0;
  /** Start times of recent stalls (buffering while playing), for the automatic quality step-down. */
  private stalls: number[] = [];
  private stallStartedAt: number | null = null;
  private longStallTimer: ReturnType<typeof setTimeout> | null = null;
  /** Last load or seek: buffering right after one is expected and not counted. */
  private settleFrom = 0;
  private lastAutoStepAt = -Infinity;
  /** The viewer picked a quality: never change it automatically. */
  private qualityPinned = false;
  /** The quality the last automatic step-down chose (carried to the next episode without pinning it). */
  private autoChosen: Quality | null = null;

  constructor(options: PlaybackControllerOptions) {
    super(IDLE);
    this.options = options;
  }

  get api(): ApiClient {
    return this.options.api;
  }

  setOptions(options: Partial<Omit<PlaybackControllerOptions, 'api'>>): void {
    this.options = { ...this.options, ...options };
  }

  // ---- adapter ------------------------------------------------------------------------------------------

  /** Connects the platform player; a running session is loaded into it at the current position. */
  attach(adapter: PlayerAdapter): void {
    if (this.adapter === adapter) return;
    this.detach();
    this.adapter = adapter;
    this.unsubscribeAdapter = adapter.subscribe(this.onPlayerEvent);
    if (this.sessionId && this.getSnapshot().info)
      void this.loadIntoAdapter(this.getSnapshot().positionMs, this.autoPlay);
  }

  detach(): void {
    if (this.adapter) this.update({ positionMs: this.readPosition() });
    this.unsubscribeAdapter();
    this.unsubscribeAdapter = noop;
    this.adapter = null;
    this.loadedInto = null;
    this.loading = false;
  }

  /** Heartbeat whenever the app is backgrounded / the tab hidden. Returns the unsubscribe function. */
  bindVisibility(source: VisibilitySource): () => void {
    return source.subscribe((visible) => {
      if (!visible) void this.sendHeartbeat();
    });
  }

  // ---- session lifecycle -----------------------------------------------------------------------------------

  /**
   * Starts playback. A no-op while the same title/episode is already starting or playing, so it is safe to
   * call from an effect keyed on the route (also after autoplay moved the route to the next episode).
   */
  start(request: PlayRequest): Promise<void> {
    const snapshot = this.getSnapshot();
    if (ACTIVE.has(snapshot.status) && snapshot.request && sameTarget(snapshot.request, request)) {
      return this.startPromise ?? Promise.resolve();
    }
    return this.begin(request);
  }

  /**
   * Ends the session (saving the final position) and returns to `idle`. Pass `{ keepalive: true }` when the page is
   * going away (web `pagehide`: tab closed, reload, bfcache), so the final stop still reaches the server.
   */
  async stop(options: StopOptions = {}): Promise<StopPlaybackResponse | null> {
    ++this.generation;
    const stopping = this.endSession(undefined, options.keepalive);
    this.releasePlayer();
    this.resetSessionFlags();
    this.update(IDLE);
    return stopping;
  }

  /** Restarts after an error at the last known position. */
  retry(): Promise<void> {
    const { request, positionMs } = this.getSnapshot();
    if (!request) return Promise.resolve();
    return this.begin({
      ...request,
      fromBeginning: false,
      startPositionMs: positionMs > 0 ? positionMs : request.startPositionMs,
    });
  }

  /** `stop()` + disconnect the adapter (unmount). The controller can be started again afterwards. */
  dispose(): Promise<StopPlaybackResponse | null> {
    const stopping = this.stop();
    this.detach();
    return stopping;
  }

  // ---- transport ---------------------------------------------------------------------------------------------

  play(): void {
    const { status, request } = this.getSnapshot();
    if (status === 'ended' && request) {
      void this.begin({ ...request, startPositionMs: 0, fromBeginning: true });
      return;
    }
    if (!this.adapter || !PLAYER_DRIVEN.has(status)) return;
    void this.playAdapter(this.adapter, this.generation);
  }

  pause(): void {
    this.adapter?.pause();
  }

  togglePlay(): void {
    if (this.adapter && !this.adapter.isPaused() && this.getSnapshot().status !== 'ended') this.pause();
    else this.play();
  }

  seekTo(positionMs: number): void {
    const { durationMs } = this.getSnapshot();
    const target = clampPositionMs(durationMs > 0 ? Math.min(positionMs, durationMs) : positionMs);
    this.settleFrom = this.now();
    this.endStall(false);
    this.adapter?.seekTo(target);
    this.applyPosition(target);
  }

  seekBy(deltaMs: number): void {
    this.seekTo(this.readPosition() + deltaMs);
  }

  skipIntro(): void {
    const { canSkipIntro, info } = this.getSnapshot();
    if (canSkipIntro && info?.markers.introEndMs != null) this.seekTo(info.markers.introEndMs);
  }

  /** Next episode when there is one, else jump to the end. */
  skipCredits(): void {
    const { nextEpisode, durationMs } = this.getSnapshot();
    if (nextEpisode) void this.playNext();
    else if (durationMs > 0) this.seekTo(durationMs);
  }

  /** Plays the next episode now (stops this session first, saving its final position). */
  playNext(): Promise<void> {
    return this.advanceToNext();
  }

  /** "Watch credits": dismiss up-next and its countdown (until the viewer seeks back before the credits). */
  cancelAutoplay(): void {
    this.upNextDismissed = true;
    this.stopCountdown();
    this.update({ upNext: null });
  }

  // ---- tracks & quality --------------------------------------------------------------------------------------

  /**
   * POST /playback/{id}/switch at the current position. The stream is reloaded (at that position, keeping the
   * paused state) when the server returns a different stream; a new token alone does not reload. Switches run
   * one at a time, in order. Resolves false when the switch failed: playback continues on the previous stream
   * (`switchError` says why), or the error state is shown when the server ended the session.
   */
  async switchTracks(change: TrackChange): Promise<boolean> {
    if (!this.sessionId || !this.getSnapshot().info) return false;
    const generation = this.generation;
    this.pendingSwitches++;
    this.update({ switching: true });
    const previous = this.switchQueue;
    const run = previous.then(() => (generation === this.generation ? this.runSwitch(change) : false));
    this.switchQueue = run.then(noop, noop);
    try {
      return await run;
    } finally {
      if (generation === this.generation && --this.pendingSwitches === 0) this.update({ switching: false });
    }
  }

  private async runSwitch(change: TrackChange): Promise<boolean> {
    const sessionId = this.sessionId;
    const current = this.getSnapshot().info;
    if (!sessionId || !current) return false;
    const generation = this.generation;
    const positionMs = clampPositionMs(this.readPosition());
    const wasPaused = this.adapter?.isPaused() ?? false;
    const body: SwitchPlaybackRequest = { positionMs, ...change };
    if (change.subtitle === undefined && this.localSubtitle !== undefined) body.subtitle = this.localSubtitle;
    const localSubtitleSeq = this.localSubtitleSeq;

    let info: PlaybackInfo;
    try {
      info = await this.api.playback.switch(sessionId, body);
    } catch (err) {
      if (generation !== this.generation) return false;
      const error = mapPlaybackError(err);
      if (isApiError(err, 'stream_ended', 'stream_limit_reached')) {
        // The server ended the session.
        this.haltByServer(error);
      } else {
        this.update({ switchError: error });
        // A refused transcoder slot may have ended the session or only refused the switch: the heartbeat
        // answers with `stop` in the first case.
        if (isApiError(err, 'transcode_limit_reached')) void this.sendHeartbeat();
      }
      return false;
    }
    if (generation !== this.generation) return false;

    const reload =
      streamIdentity(current.streamUrl) !== streamIdentity(info.streamUrl) ||
      current.mimeType !== info.mimeType;
    // A text subtitle picked client-side while this switch was in flight stays (unless the new stream burns one in).
    const burnsIn =
      info.subtitleTracks.find((t) => t.id === info.selectedSubtitleId)?.requiresBurnIn ?? false;
    const keepLocal = this.localSubtitleSeq !== localSubtitleSeq && change.subtitle === undefined && !burnsIn;
    if (!keepLocal) this.localSubtitle = undefined;
    const request = this.getSnapshot().request;
    this.update({
      info,
      switchError: null,
      durationMs: info.durationMs || this.getSnapshot().durationMs,
      selectedAudioIndex: info.selectedAudioIndex,
      selectedSubtitleId: keepLocal ? this.getSnapshot().selectedSubtitleId : info.selectedSubtitleId,
      nextEpisode: info.nextEpisode ?? this.getSnapshot().nextEpisode,
      request: request && change.maxQuality ? { ...request, maxQuality: change.maxQuality } : request,
    });
    if (reload) await this.loadIntoAdapter(positionMs, !wasPaused);
    else if (this.adapter) this.applySubtitle(this.adapter);
    return true;
  }

  selectAudioTrack(index: number): Promise<boolean> {
    return this.switchTracks({ audioStreamIndex: index });
  }

  /**
   * Text subtitles (WebVTT) are switched client-side when the adapter can side-load them and nothing is burned
   * into the current stream — no rebuffering. Image subtitles (burn-in) and leaving a burned-in track go
   * through the server.
   */
  async selectSubtitleTrack(trackId: string | null): Promise<boolean> {
    const info = this.getSnapshot().info;
    if (!info) return false;
    const track = trackId === null ? null : info.subtitleTracks.find((t) => t.id === trackId);
    if (track === undefined) return false;
    const burnedIn =
      info.subtitleTracks.find((t) => t.id === info.selectedSubtitleId)?.requiresBurnIn ?? false;
    const sideloadable = track === null || (track.url !== null && !track.requiresBurnIn);
    if (this.adapter?.setSubtitleTrack && !burnedIn && sideloadable) {
      this.localSubtitle = track ? { kind: track.kind, id: track.id } : null;
      this.localSubtitleSeq++;
      this.update({ selectedSubtitleId: track?.id ?? null });
      this.applySubtitle(this.adapter);
      return true;
    }
    return this.switchTracks({ subtitle: track ? { kind: track.kind, id: track.id } : null });
  }

  selectQuality(maxQuality: Quality): Promise<boolean> {
    this.qualityPinned = true;
    this.update({ autoQuality: null });
    return this.switchTracks({ maxQuality });
  }

  /**
   * Sends a heartbeat now (also called on pause, seek and backgrounding). While one is in flight, another is
   * sent right after it, so the newest position and state always reach the server.
   */
  async sendHeartbeat(): Promise<void> {
    const sessionId = this.sessionId;
    if (!sessionId) return;
    if (this.heartbeat?.sessionId === sessionId) {
      this.heartbeat.queued = true;
      return;
    }
    const generation = this.generation;
    const beat = { sessionId, queued: false };
    this.heartbeat = beat;
    try {
      const res = await this.api.playback.progress(sessionId, {
        positionMs: clampPositionMs(this.readPosition()),
        state: this.playerState(),
      });
      if (res.stop && generation === this.generation && this.sessionId === sessionId) {
        this.haltByServer(playbackErrorFromStopReason(res.stop.reason));
      }
    } catch (err) {
      if (generation !== this.generation || this.sessionId !== sessionId) return;
      if (
        isApiError(err, 'stream_ended', 'subscription_required', 'profile_required', 'not_found', 'forbidden')
      ) {
        this.haltByServer(mapPlaybackError(err));
      }
      // Anything else (offline, 5xx): the next heartbeat retries.
    } finally {
      if (this.heartbeat === beat) this.heartbeat = null;
    }
    if (beat.queued && generation === this.generation && this.sessionId === sessionId)
      await this.sendHeartbeat();
  }

  // ---- internals ---------------------------------------------------------------------------------------------

  private get autoPlay(): boolean {
    return this.options.autoPlay ?? true;
  }

  private update(patch: Partial<PlaybackSnapshot>): void {
    const current = this.getSnapshot();
    const changed = (Object.keys(patch) as Array<keyof PlaybackSnapshot>).some(
      (key) => !Object.is(current[key], patch[key]),
    );
    if (changed) this.setState({ ...current, ...patch });
  }

  private async advanceToNext(finalPositionMs?: number): Promise<void> {
    const { upNext, nextEpisode, request } = this.getSnapshot();
    const next = upNext?.episode ?? nextEpisode;
    if (!next) return;
    this.stopCountdown();
    const promise = this.begin(
      { titleId: next.titleId, episodeId: next.episodeId, maxQuality: request?.maxQuality },
      finalPositionMs,
    );
    this.options.onEpisodeChange?.(next);
    await promise;
  }

  /** `finalPositionMs`: where the previous session ended (default: the player's position). */
  private begin(request: PlayRequest, finalPositionMs?: number): Promise<void> {
    const generation = ++this.generation;
    const previous = this.endSession(finalPositionMs);
    if (this.loadedInto && this.adapter) pauseQuietly(this.adapter);
    this.resetSessionFlags();
    // A quality the viewer asked for is kept; one the step-down chose may be lowered further.
    this.qualityPinned = request.maxQuality !== undefined && request.maxQuality !== this.autoChosen;
    this.update({
      ...IDLE,
      status: 'starting',
      request,
      positionMs: request.fromBeginning ? 0 : (request.startPositionMs ?? 0),
    });
    const promise = this.runStart(generation, request, previous);
    this.startPromise = promise;
    void promise.finally(() => {
      if (this.startPromise === promise) this.startPromise = null;
    });
    return promise;
  }

  private async runStart(
    generation: number,
    request: PlayRequest,
    previous: Promise<unknown>,
  ): Promise<void> {
    // The previous session must save its final position before a new one replaces it on this device.
    await previous;
    if (generation !== this.generation) return;
    let info: PlaybackInfo;
    try {
      info = await this.api.playback.start(this.startInput(request));
    } catch (err) {
      if (generation === this.generation) this.fail(mapPlaybackError(err));
      return;
    }
    if (generation !== this.generation) {
      // Stopped or superseded while starting: release the orphaned stream slot.
      void this.api.playback.stop(info.sessionId, { positionMs: info.startPositionMs }).catch(noop);
      return;
    }
    this.sessionId = info.sessionId;
    this.update({
      status: 'loading',
      info,
      durationMs: info.durationMs,
      nextEpisode: info.nextEpisode,
      selectedAudioIndex: info.selectedAudioIndex,
      selectedSubtitleId: info.selectedSubtitleId,
    });
    this.applyPosition(info.startPositionMs);
    this.startHeartbeat(info.heartbeatIntervalMs);
    await this.loadIntoAdapter(info.startPositionMs, this.autoPlay);
  }

  private startInput(request: PlayRequest): StartPlaybackInput {
    const { capabilities } = this.options;
    const input: StartPlaybackInput = {
      titleId: request.titleId,
      capabilities: typeof capabilities === 'function' ? capabilities() : capabilities,
    };
    if (request.episodeId) input.episodeId = request.episodeId;
    if (request.fromBeginning) input.startPositionMs = 0;
    else if (request.startPositionMs !== undefined)
      input.startPositionMs = clampPositionMs(request.startPositionMs);
    if (request.mediaFileId) input.mediaFileId = request.mediaFileId;
    if (request.audioStreamIndex !== undefined) input.audioStreamIndex = request.audioStreamIndex;
    if (request.subtitle !== undefined) input.subtitle = request.subtitle;
    if (request.maxQuality) input.maxQuality = request.maxQuality;
    return input;
  }

  private async loadIntoAdapter(positionMs: number, play: boolean): Promise<void> {
    const adapter = this.adapter;
    const info = this.getSnapshot().info;
    if (!adapter || !info || !this.sessionId) return;
    const generation = this.generation;
    const seq = ++this.loadSeq;
    const url = this.api.absolute(info.streamUrl);
    const startMs = clampPositionMs(positionMs);
    if (this.getSnapshot().positionMs !== startMs) this.applyPosition(startMs);
    this.loadedInto = adapter;
    this.loading = true;
    try {
      await adapter.load(url, startMs, info.mimeType);
    } catch (err) {
      if (seq !== this.loadSeq) return; // superseded by a newer load
      if (generation === this.generation && this.adapter === adapter) this.failAndStop(playerError(err));
      this.loading = false;
      return;
    }
    if (seq !== this.loadSeq) return;
    this.loading = false;
    this.settleFrom = this.now();
    this.endStall(false);
    if (generation !== this.generation || this.adapter !== adapter) return;
    this.applySubtitle(adapter);
    if (play) await this.playAdapter(adapter, generation);
    else this.setPlayerStatus('paused');
  }

  private async playAdapter(adapter: PlayerAdapter, generation: number): Promise<void> {
    try {
      await adapter.play();
    } catch {
      // Autoplay blocked (browsers) or interrupted: show the paused state, the viewer presses play.
      if (generation === this.generation) this.setPlayerStatus('paused');
      return;
    }
    if (generation === this.generation && this.getSnapshot().status === 'loading') {
      this.setPlayerStatus(adapter.isPaused() ? 'paused' : adapter.isBuffering() ? 'buffering' : 'playing');
    }
  }

  private applySubtitle(adapter: PlayerAdapter): void {
    if (!adapter.setSubtitleTrack) return;
    const { info, selectedSubtitleId } = this.getSnapshot();
    const track: PlaybackSubtitleTrack | undefined = info?.subtitleTracks.find(
      (t) => t.id === selectedSubtitleId,
    );
    adapter.setSubtitleTrack(
      track && track.url && !track.requiresBurnIn
        ? { id: track.id, url: this.api.absolute(track.url), language: track.language, label: track.label }
        : null,
    );
  }

  private readonly onPlayerEvent = (event: PlayerEvent): void => {
    if (!this.sessionId) return;
    // While a stream loads, only its duration and fatal errors are meaningful.
    if (this.loading && event.type !== 'durationchange' && event.type !== 'error') return;
    switch (event.type) {
      case 'timeupdate':
        this.applyPosition(event.positionMs);
        break;
      case 'seeked':
        this.applyPosition(event.positionMs);
        void this.sendHeartbeat();
        break;
      case 'playing':
        this.setPlayerStatus('playing');
        break;
      case 'paused':
        this.setPlayerStatus('paused');
        void this.sendHeartbeat();
        break;
      case 'buffering': {
        const wasPlaying = this.getSnapshot().status === 'playing';
        this.setPlayerStatus(event.buffering ? 'buffering' : this.adapter?.isPaused() ? 'paused' : 'playing');
        if (event.buffering && wasPlaying) this.beginStall();
        else if (!event.buffering) this.endStall(true);
        break;
      }
      case 'durationchange':
        if (event.durationMs > 0 && Number.isFinite(event.durationMs)) {
          this.update({ durationMs: Math.round(event.durationMs) });
          this.applyPosition(this.getSnapshot().positionMs);
        }
        break;
      case 'ended':
        void this.handleEnded();
        break;
      case 'error':
        this.failAndStop(playerError(event.error));
        break;
    }
  };

  private setPlayerStatus(status: PlaybackStatus): void {
    if (PLAYER_DRIVEN.has(this.getSnapshot().status)) this.update({ status });
  }

  private readPosition(): number {
    const adapter = this.adapter;
    if (adapter && this.loadedInto === adapter && !this.loading) {
      const position = adapter.getPositionMs();
      if (Number.isFinite(position)) return position;
    }
    return this.getSnapshot().positionMs;
  }

  private playerState(): PlaybackState {
    const adapter = this.adapter;
    if (!adapter || this.getSnapshot().status === 'loading') return 'buffering';
    if (adapter.isPaused()) return 'paused';
    return adapter.isBuffering() ? 'buffering' : 'playing';
  }

  private creditsStartMs(info: PlaybackInfo, durationMs: number): number | null {
    if (info.markers.creditsStartMs != null) return info.markers.creditsStartMs;
    if (info.episode && durationMs > 0)
      return Math.max(0, durationMs - (this.options.creditsFallbackMs ?? DEFAULT_CREDITS_FALLBACK_MS));
    return null;
  }

  /** Position changed: recompute skip-intro / credits / up-next and prefetch the next episode near the end. */
  private applyPosition(rawPositionMs: number): void {
    const snapshot = this.getSnapshot();
    const info = snapshot.info;
    const positionMs = clampPositionMs(rawPositionMs);
    if (!info) {
      if (positionMs !== snapshot.positionMs) this.update({ positionMs });
      return;
    }
    const { introStartMs, introEndMs } = info.markers;
    const canSkipIntro =
      introStartMs != null && introEndMs != null && positionMs >= introStartMs && positionMs < introEndMs;
    const creditsAt = this.creditsStartMs(info, snapshot.durationMs);
    const inCredits = creditsAt != null && positionMs >= creditsAt;

    if (info.episode && !this.prefetchedNext && creditsAt != null) {
      const prefetchAt = creditsAt - (this.options.nextEpisodePrefetchMs ?? DEFAULT_NEXT_PREFETCH_MS);
      if (positionMs >= prefetchAt) this.prefetchNextEpisode(info);
    }

    let upNext = snapshot.upNext;
    if (!inCredits && snapshot.status !== 'ended') {
      if (upNext) this.stopCountdown();
      upNext = null;
      this.upNextDismissed = false;
    } else if (
      inCredits &&
      !upNext &&
      !this.upNextDismissed &&
      snapshot.nextEpisode &&
      snapshot.status !== 'ended'
    ) {
      upNext = {
        episode: snapshot.nextEpisode,
        countdownMs: this.autoplayEnabled ? this.countdownLength : null,
      };
      if (this.autoplayEnabled) this.startCountdown();
    }

    if (
      positionMs !== snapshot.positionMs ||
      canSkipIntro !== snapshot.canSkipIntro ||
      inCredits !== snapshot.inCredits ||
      upNext !== snapshot.upNext
    ) {
      this.update({ positionMs, canSkipIntro, inCredits, upNext });
    }
  }

  private get autoplayEnabled(): boolean {
    return this.options.autoplayNextEpisode ?? true;
  }

  private get countdownLength(): number {
    return this.options.autoplayCountdownMs ?? DEFAULT_AUTOPLAY_COUNTDOWN_MS;
  }

  private prefetchNextEpisode(info: PlaybackInfo): void {
    this.prefetchedNext = true;
    const generation = this.generation;
    this.api.playback.next(info.title.id, info.episode?.id).then(
      (next) => {
        if (generation !== this.generation) return;
        const { upNext } = this.getSnapshot();
        this.update({ nextEpisode: next, upNext: upNext && next ? { ...upNext, episode: next } : upNext });
        if (!next && upNext) this.cancelUpNext();
        this.applyPosition(this.getSnapshot().positionMs);
      },
      noop, // keep the episode from PlaybackInfo
    );
  }

  private cancelUpNext(): void {
    this.stopCountdown();
    this.update({ upNext: null });
  }

  private startCountdown(): void {
    this.stopCountdown();
    this.countdownTimer = setInterval(() => {
      const { upNext, status } = this.getSnapshot();
      if (!upNext || upNext.countdownMs === null) return this.stopCountdown();
      if (status === 'paused') return; // the countdown waits while paused
      const remaining = upNext.countdownMs - COUNTDOWN_TICK_MS;
      if (remaining <= 0) {
        this.stopCountdown();
        void this.playNext();
        return;
      }
      this.update({ upNext: { ...upNext, countdownMs: remaining } });
    }, COUNTDOWN_TICK_MS);
  }

  private stopCountdown(): void {
    if (this.countdownTimer) clearInterval(this.countdownTimer);
    this.countdownTimer = null;
  }

  private async handleEnded(): Promise<void> {
    const { nextEpisode, durationMs, positionMs } = this.getSnapshot();
    const finalMs = durationMs > 0 ? durationMs : positionMs;
    if (nextEpisode && this.autoplayEnabled && !this.upNextDismissed) {
      await this.advanceToNext(finalMs);
      return;
    }
    const generation = this.generation;
    this.stopCountdown();
    const stopping = this.endSession(finalMs);
    this.update({
      status: 'ended',
      positionMs: finalMs,
      canSkipIntro: false,
      upNext: nextEpisode ? { episode: nextEpisode, countdownMs: null } : null,
    });
    const res = await stopping;
    const snapshot = this.getSnapshot();
    if (
      generation === this.generation &&
      snapshot.status === 'ended' &&
      !snapshot.upNext &&
      res?.nextEpisode
    ) {
      this.update({ nextEpisode: res.nextEpisode, upNext: { episode: res.nextEpisode, countdownMs: null } });
    }
  }

  private startHeartbeat(intervalMs: number): void {
    this.stopHeartbeat();
    const ms = intervalMs > 0 ? intervalMs : PLAYBACK_HEARTBEAT_INTERVAL_MS;
    this.heartbeatTimer = setInterval(() => void this.sendHeartbeat(), ms);
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = null;
  }

  /** Detaches the current session and stops it on the server with its final position (never rejects). */
  private endSession(finalPositionMs?: number, keepalive = false): Promise<StopPlaybackResponse | null> {
    const sessionId = this.sessionId;
    const info = this.getSnapshot().info;
    const positionMs = clampPositionMs(finalPositionMs ?? this.readPosition());
    this.sessionId = null;
    this.stopHeartbeat();
    this.stopCountdown();
    if (!sessionId || !info) return Promise.resolve(null);
    const ended: EndedSession = {
      sessionId,
      titleId: info.title.id,
      episodeId: info.episode?.id ?? null,
      positionMs,
    };
    const request = keepalive
      ? this.api.playback.stop(sessionId, { positionMs }, { keepalive: true })
      : this.api.playback.stop(sessionId, { positionMs });
    return request.then(
      (res) => {
        this.options.onSessionEnd?.(ended);
        return res;
      },
      () => {
        this.options.onSessionEnd?.(ended);
        return null;
      },
    );
  }

  /** The server already ended the session (stop instruction / 410): halt without calling stop. */
  private haltByServer(error: PlaybackError): void {
    const sessionId = this.sessionId;
    const info = this.getSnapshot().info;
    const positionMs = clampPositionMs(this.readPosition());
    ++this.generation;
    this.sessionId = null;
    this.stopHeartbeat();
    this.stopCountdown();
    this.releasePlayer();
    this.update({ status: 'error', error, switching: false, upNext: null, positionMs });
    if (sessionId && info)
      this.options.onSessionEnd?.({
        sessionId,
        titleId: info.title.id,
        episodeId: info.episode?.id ?? null,
        positionMs,
      });
    this.options.onError?.(error);
  }

  /** The player failed: save the position, end the session, show the error (retry restarts there). */
  private failAndStop(error: PlaybackError): void {
    const positionMs = clampPositionMs(this.readPosition());
    ++this.generation;
    void this.endSession(positionMs);
    this.releasePlayer();
    this.update({ status: 'error', error, switching: false, upNext: null, positionMs });
    this.options.onError?.(error);
  }

  private fail(error: PlaybackError): void {
    this.update({ status: 'error', error });
    this.options.onError?.(error);
  }

  private releasePlayer(): void {
    const adapter = this.adapter;
    if (adapter && this.loadedInto) {
      pauseQuietly(adapter);
      try {
        adapter.unload?.();
      } catch {
        // Already released by the platform (e.g. the native player of an unmounting screen).
      }
    }
    this.loadedInto = null;
    this.loading = false;
  }

  // ---- automatic quality step-down ---------------------------------------------------------------------------

  private now(): number {
    return (this.options.now ?? Date.now)();
  }

  /** Buffering started while playing. Ignored right after a load or seek (the buffer is being filled). */
  private beginStall(): void {
    if (this.stallStartedAt !== null || this.now() - this.settleFrom < STALL_GRACE_MS) return;
    this.stallStartedAt = this.now();
    this.longStallTimer = setTimeout(() => {
      this.longStallTimer = null;
      void this.maybeStepDown(true);
    }, LONG_STALL_MS);
  }

  /** Buffering ended (`count`: it was a real stall that may add up to a step-down). */
  private endStall(count: boolean): void {
    if (this.longStallTimer) clearTimeout(this.longStallTimer);
    this.longStallTimer = null;
    const started = this.stallStartedAt;
    this.stallStartedAt = null;
    if (!count || started === null) return;
    const now = this.now();
    this.stalls = [...this.stalls.filter((t) => now - t < STALL_WINDOW_MS), started];
    if (this.stalls.length >= STALLS_BEFORE_STEP_DOWN) void this.maybeStepDown(false);
  }

  /** Lowers the quality one step (once per cooldown) unless the viewer chose one or there is none lower. */
  private async maybeStepDown(longStall: boolean): Promise<void> {
    if (this.options.autoQuality === false || this.qualityPinned || this.pendingSwitches > 0) return;
    const { info, status } = this.getSnapshot();
    if (!info || !this.sessionId || !this.adapter || (status !== 'playing' && status !== 'buffering')) return;
    if (longStall && status !== 'buffering') return;
    const now = this.now();
    if (now - this.lastAutoStepAt < AUTO_STEP_COOLDOWN_MS) return;
    const index = QUALITY_ORDER.indexOf(info.quality);
    if (index <= 0) return;
    const to = QUALITY_ORDER[index - 1]!;
    this.lastAutoStepAt = now;
    this.stalls = [];
    const from = info.quality;
    if (await this.switchTracks({ maxQuality: to })) {
      this.autoChosen = to;
      this.update({ autoQuality: { from, to } });
    }
  }

  private resetSessionFlags(): void {
    this.endStall(false);
    this.stalls = [];
    this.lastAutoStepAt = -Infinity;
    this.prefetchedNext = false;
    this.upNextDismissed = false;
    this.localSubtitle = undefined;
    this.pendingSwitches = 0;
    this.switchQueue = Promise.resolve();
    this.stopCountdown();
  }
}

function pauseQuietly(adapter: PlayerAdapter): void {
  try {
    adapter.pause();
  } catch {
    // A released native player may throw; there is nothing left to pause then.
  }
}
