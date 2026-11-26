import type { PlayerAdapter, PlayerEvent, SideloadedSubtitle } from '../src';

/** A scriptable `PlayerAdapter`: tests move the clock (`position`) and emit player events by hand. */
export class FakeAdapter implements PlayerAdapter {
  position = 0;
  duration = 0;
  paused = true;
  buffering = false;
  loads: Array<{ url: string; startPositionMs: number; mimeType: string }> = [];
  subtitles: Array<SideloadedSubtitle | null> = [];
  seeks: number[] = [];
  playCalls = 0;
  unloads = 0;
  /** Make the next `play()` reject (browser autoplay policy). */
  rejectPlay = false;
  private listeners = new Set<(event: PlayerEvent) => void>();
  setSubtitleTrack?: (track: SideloadedSubtitle | null) => void;

  /** `sideload: false` → an adapter without `setSubtitleTrack` (subtitles switched on the server). */
  constructor(options: { sideload?: boolean } = {}) {
    if (options.sideload !== false) this.setSubtitleTrack = (track) => this.subtitles.push(track);
  }

  load(url: string, startPositionMs: number, mimeType: string): void {
    this.loads.push({ url, startPositionMs, mimeType });
    this.position = startPositionMs;
  }

  async play(): Promise<void> {
    this.playCalls++;
    if (this.rejectPlay) {
      this.rejectPlay = false;
      throw new DOMException('play() was blocked', 'NotAllowedError');
    }
    this.paused = false;
    this.emit({ type: 'playing' });
  }

  pause(): void {
    if (this.paused) return;
    this.paused = true;
    this.emit({ type: 'paused' });
  }

  seekTo(positionMs: number): void {
    this.seeks.push(positionMs);
    this.position = positionMs;
    this.emit({ type: 'seeked', positionMs });
  }

  getPositionMs = () => this.position;
  getDurationMs = () => this.duration;
  isPaused = () => this.paused;
  isBuffering = () => this.buffering;

  subscribe(listener: (event: PlayerEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  unload(): void {
    this.unloads++;
  }

  get listenerCount(): number {
    return this.listeners.size;
  }

  /** Advance playback to `positionMs` and emit timeupdate. */
  tick(positionMs: number): void {
    this.position = positionMs;
    this.emit({ type: 'timeupdate', positionMs });
  }

  emit(event: PlayerEvent): void {
    for (const listener of [...this.listeners]) listener(event);
  }
}
