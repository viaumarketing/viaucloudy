import type { VideoPlayerEvents, VideoPlayerStatus, VideoSource } from 'expo-video';
import type { VideoPlayerLike } from '../src/player/expoVideoAdapter';

type Listener = (payload: never) => void;

/**
 * A scriptable stand-in for expo-video's `VideoPlayer` (AVPlayer / ExoPlayer): tests drive its status, clock
 * and events the way the native players report them.
 */
export class FakeVideoPlayer implements VideoPlayerLike {
  playing = false;
  status: VideoPlayerStatus = 'idle';
  duration = 0;
  currentTime = 0;
  timeUpdateEventInterval = 0;
  sources: VideoSource[] = [];
  seeks: number[] = [];
  private listeners = new Map<string, Set<Listener>>();

  constructor() {
    // Record every seek (setting currentTime is how expo-video seeks).
    let time = 0;
    Object.defineProperty(this, 'currentTime', {
      get: () => time,
      set: (value: number) => {
        time = value;
        this.seeks.push(value);
      },
    });
  }

  play() {
    this.playing = true;
    this.emit('playingChange', { isPlaying: true });
  }

  pause() {
    this.playing = false;
    this.emit('playingChange', { isPlaying: false });
  }

  replaceAsync(source: VideoSource): Promise<void> {
    this.sources.push(source);
    this.playing = false;
    return Promise.resolve();
  }

  addListener<E extends keyof VideoPlayerEvents>(event: E, listener: VideoPlayerEvents[E]) {
    const set = this.listeners.get(event) ?? new Set<Listener>();
    set.add(listener as unknown as Listener);
    this.listeners.set(event, set);
    return { remove: () => set.delete(listener as unknown as Listener) };
  }

  listenerCount(event?: keyof VideoPlayerEvents): number {
    if (event) return this.listeners.get(event)?.size ?? 0;
    return [...this.listeners.values()].reduce((n, set) => n + set.size, 0);
  }

  emit<E extends keyof VideoPlayerEvents>(event: E, ...payload: Parameters<VideoPlayerEvents[E]>) {
    for (const listener of [...(this.listeners.get(event) ?? [])])
      (listener as (...args: unknown[]) => void)(...payload);
  }

  // ---- scripted native behaviour ----

  setStatus(status: VideoPlayerStatus, error?: string) {
    const oldStatus = this.status;
    this.status = status;
    this.emit('statusChange', { status, oldStatus, ...(error ? { error: { message: error } } : {}) });
  }

  /** The new source's metadata arrived and it can play. */
  becomeReady(durationSeconds: number) {
    this.duration = durationSeconds;
    this.setStatus('loading');
    this.emit('sourceLoad', {
      videoSource: this.sources[this.sources.length - 1] ?? null,
      duration: durationSeconds,
      availableVideoTracks: [],
      availableSubtitleTracks: [],
      availableAudioTracks: [],
    });
    this.setStatus('readyToPlay');
  }

  tick(seconds: number) {
    Object.getOwnPropertyDescriptor(this, 'currentTime'); // keep the accessor
    this.seeksSilently(seconds);
    this.emit('timeUpdate', {
      currentTime: seconds,
      currentLiveTimestamp: null,
      currentOffsetFromLive: null,
      bufferedPosition: seconds + 5,
    });
  }

  /** Moves the clock without recording a seek (normal playback). */
  private seeksSilently(seconds: number) {
    const before = this.seeks.length;
    this.currentTime = seconds;
    this.seeks.length = before;
  }
}
