import type { PlayerEvent } from '@viaucloudy/app-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createHlsAttacher,
  HLS_CONFIG,
  HlsPlaybackError,
  prefersNativeHls,
  type HlsConstructorLike,
  type HlsErrorData,
} from './hls';
import { createWebPlayerAdapter, cueLines } from './web-adapter';

// ---- fakes --------------------------------------------------------------------------------------------------

class FakeHls {
  static instances: FakeHls[] = [];
  static supported = true;
  static isSupported() {
    return FakeHls.supported;
  }
  static readonly Events = { ERROR: 'hlsError', FRAG_BUFFERED: 'hlsFragBuffered' };
  static readonly ErrorTypes = { NETWORK_ERROR: 'networkError', MEDIA_ERROR: 'mediaError' };

  readonly handlers = new Map<string, Array<(event: string, data: HlsErrorData) => void>>();
  source: string | null = null;
  media: HTMLMediaElement | null = null;
  destroyed = false;
  recoverCalls = 0;
  startLoadCalls = 0;

  constructor(readonly config: Record<string, unknown> = {}) {
    FakeHls.instances.push(this);
  }
  on(event: string, listener: (event: string, data: HlsErrorData) => void) {
    this.handlers.set(event, [...(this.handlers.get(event) ?? []), listener]);
  }
  loadSource(url: string) {
    this.source = url;
  }
  attachMedia(media: HTMLMediaElement) {
    this.media = media;
  }
  startLoad() {
    this.startLoadCalls++;
  }
  recoverMediaError() {
    this.recoverCalls++;
  }
  destroy() {
    this.destroyed = true;
  }
  emit(event: string, data: Partial<HlsErrorData> = {}) {
    for (const fn of this.handlers.get(event) ?? [])
      fn(event, { type: '', details: '', fatal: false, ...data } as HlsErrorData);
  }
  error(data: Partial<HlsErrorData>) {
    this.emit(FakeHls.Events.ERROR, data);
  }
}

const loadHls = () => Promise.resolve(FakeHls as unknown as HlsConstructorLike);

/** jsdom has no TextTrack: each <track> gets a scriptable one. */
class FakeTextTrack extends EventTarget {
  mode: TextTrackMode = 'disabled';
  activeCues: { length: number; [index: number]: { text: string } } | null = { length: 0 };
  setActive(texts: string[]) {
    const list: { length: number; [index: number]: { text: string } } = { length: texts.length };
    texts.forEach((text, i) => (list[i] = { text }));
    this.activeCues = list;
    this.dispatchEvent(new Event('cuechange'));
  }
}
const tracks = new WeakMap<HTMLTrackElement, FakeTextTrack>();

interface FakeVideo extends HTMLVideoElement {
  fake: { currentTime: number; duration: number; paused: boolean; readyState: number; nativeHls: boolean };
}

function makeVideo(): FakeVideo {
  const video = document.createElement('video') as FakeVideo;
  const fake = { currentTime: 0, duration: Number.NaN, paused: true, readyState: 0, nativeHls: false };
  video.fake = fake;
  Object.defineProperties(video, {
    currentTime: { get: () => fake.currentTime, set: (v: number) => (fake.currentTime = v), configurable: true },
    duration: { get: () => fake.duration, configurable: true },
    paused: { get: () => fake.paused, configurable: true },
    readyState: { get: () => fake.readyState, configurable: true },
    textTracks: {
      get: () => Array.from(video.querySelectorAll('track')).map((el) => (el as HTMLTrackElement).track),
      configurable: true,
    },
  });
  video.canPlayType = (type: string) => (/mpegurl/i.test(type) && fake.nativeHls ? 'maybe' : '');
  video.load = vi.fn();
  video.play = vi.fn(async () => {
    fake.paused = false;
    video.dispatchEvent(new Event('playing'));
  });
  video.pause = vi.fn(() => {
    fake.paused = true;
    video.dispatchEvent(new Event('pause'));
  });
  document.body.appendChild(video);
  return video;
}

const metadata = (video: HTMLVideoElement, durationS = 60) => {
  (video as FakeVideo).fake.duration = durationS;
  video.dispatchEvent(new Event('loadedmetadata'));
};
const flush = () => vi.advanceTimersByTimeAsync(0);
const lastHls = () => FakeHls.instances.at(-1)!;
const HLS = 'application/vnd.apple.mpegurl';

beforeEach(() => {
  vi.useFakeTimers();
  FakeHls.instances = [];
  FakeHls.supported = true;
  Object.defineProperty(HTMLTrackElement.prototype, 'track', {
    configurable: true,
    get(this: HTMLTrackElement) {
      let track = tracks.get(this);
      if (!track) tracks.set(this, (track = new FakeTextTrack()));
      return track;
    },
  });
});
afterEach(() => {
  vi.useRealTimers();
  delete (HTMLTrackElement.prototype as { track?: unknown }).track;
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

// ---- loading ------------------------------------------------------------------------------------------------

describe('loading streams', () => {
  it('plays files directly through src (HTTP Range) and seeks to the start position once loaded', async () => {
    const video = makeVideo();
    const adapter = createWebPlayerAdapter(video, { loadHls, preferNativeHls: false });
    const loading = adapter.load('http://nas/api/v1/stream/s1/file?token=t', 12_500, 'video/mp4');
    expect(video.getAttribute('src')).toBe('http://nas/api/v1/stream/s1/file?token=t');
    expect(video.load).toHaveBeenCalled();
    metadata(video);
    await loading;
    expect(video.currentTime).toBe(12.5);
    expect(FakeHls.instances).toHaveLength(0);
    expect(adapter.getDurationMs()).toBe(60_000);
  });

  it('attaches hls.js (lazily loaded) where there is no native HLS', async () => {
    const video = makeVideo();
    const adapter = createWebPlayerAdapter(video, { loadHls, preferNativeHls: false });
    const loading = adapter.load('http://nas/master.m3u8?token=t', 0, HLS);
    await flush();
    const hls = lastHls();
    expect(hls.source).toBe('http://nas/master.m3u8?token=t');
    expect(hls.media).toBe(video);
    expect(hls.config).toMatchObject({ fragLoadPolicy: { default: { maxTimeToFirstByteMs: 20_000 } } });
    expect(video.getAttribute('src')).toBeNull();
    metadata(video);
    await expect(loading).resolves.toBeUndefined();
  });

  it('uses the native HLS player on Safari', async () => {
    const video = makeVideo();
    video.fake.nativeHls = true;
    const adapter = createWebPlayerAdapter(video, { loadHls, preferNativeHls: true });
    const loading = adapter.load('http://nas/master.m3u8', 0, HLS);
    await flush();
    expect(video.getAttribute('src')).toBe('http://nas/master.m3u8');
    expect(FakeHls.instances).toHaveLength(0);
    metadata(video);
    await loading;
  });

  it('a new load destroys the previous hls.js instance; unload releases the stream', async () => {
    const video = makeVideo();
    const adapter = createWebPlayerAdapter(video, { loadHls, preferNativeHls: false });
    const first = adapter.load('http://nas/a.m3u8', 0, HLS);
    await flush();
    const a = lastHls();
    const second = adapter.load('http://nas/b.m3u8', 30_000, HLS);
    await expect(first).rejects.toMatchObject({ name: 'AbortError' });
    await flush();
    expect(a.destroyed).toBe(true);
    const b = lastHls();
    metadata(video);
    await second;
    expect(video.currentTime).toBe(30);
    adapter.unload!();
    expect(b.destroyed).toBe(true);
  });

  it('reports a browser without MSE as a fatal error', async () => {
    FakeHls.supported = false;
    const video = makeVideo();
    const adapter = createWebPlayerAdapter(video, { loadHls, preferNativeHls: false });
    const loading = adapter.load('http://nas/a.m3u8', 0, HLS);
    await expect(loading).rejects.toBeInstanceOf(HlsPlaybackError);
  });
});

describe('prefersNativeHls', () => {
  const mse = (ok: boolean) => ({ isTypeSupported: () => ok });
  it('prefers native HLS on Safari, hls.js on Chrome / Edge / Firefox', () => {
    const safari =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
    const chrome =
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
    const firefox = 'Mozilla/5.0 (Windows NT 10.0; rv:140.0) Gecko/20100101 Firefox/140.0';
    expect(prefersNativeHls({ userAgent: safari, mediaSource: mse(true) })).toBe(true);
    expect(prefersNativeHls({ userAgent: chrome, mediaSource: mse(true) })).toBe(false);
    expect(prefersNativeHls({ userAgent: firefox, mediaSource: mse(true) })).toBe(false);
  });
  it('falls back to native HLS without Media Source Extensions for H.264', () => {
    expect(prefersNativeHls({ userAgent: 'SmartTV', mediaSource: null })).toBe(true);
    expect(prefersNativeHls({ userAgent: 'Chrome/140', mediaSource: mse(false) })).toBe(true);
  });
});

// ---- hls.js errors ------------------------------------------------------------------------------------------

async function playingHls(options: Parameters<typeof createWebPlayerAdapter>[1] = {}) {
  const video = makeVideo();
  const adapter = createWebPlayerAdapter(video, { loadHls, preferNativeHls: false, ...options });
  const events: PlayerEvent[] = [];
  adapter.subscribe((e) => events.push(e));
  const loading = adapter.load('http://nas/master.m3u8', 0, HLS);
  await flush();
  metadata(video);
  await loading;
  return { video, adapter, events, hls: lastHls(), errors: () => events.filter((e) => e.type === 'error') };
}

describe('hls.js error recovery', () => {
  it('recovers decoder errors twice, then reports a fatal media error', async () => {
    const { hls, errors } = await playingHls();
    hls.error({ type: 'mediaError', details: 'bufferAppendError', fatal: true });
    hls.error({ type: 'mediaError', details: 'bufferAppendError', fatal: true });
    expect(hls.recoverCalls).toBe(2);
    expect(errors()).toHaveLength(0);
    hls.error({ type: 'mediaError', details: 'bufferAppendError', fatal: true });
    expect(errors()).toHaveLength(1);
    const error = (errors()[0] as { error: HlsPlaybackError }).error;
    expect(error).toBeInstanceOf(HlsPlaybackError);
    expect(error.kind).toBe('media');
  });

  it('ignores non-fatal errors (hls.js retries those itself)', async () => {
    const { hls, errors } = await playingHls();
    hls.error({ type: 'mediaError', details: 'bufferStalledError', fatal: false });
    expect(errors()).toHaveLength(0);
    expect(hls.recoverCalls).toBe(0);
  });

  it('resumes loading after fatal network errors with backoff, then gives up', async () => {
    const { hls, errors } = await playingHls();
    for (const wait of [1000, 2000, 4000]) {
      hls.error({ type: 'networkError', details: 'fragLoadError', fatal: true, response: { code: 503 } });
      await vi.advanceTimersByTimeAsync(wait - 1);
      const before = hls.startLoadCalls;
      await vi.advanceTimersByTimeAsync(1);
      expect(hls.startLoadCalls).toBe(before + 1);
    }
    hls.error({ type: 'networkError', details: 'fragLoadError', fatal: true, response: { code: 503 } });
    expect(errors()).toHaveLength(1);
    expect((errors()[0] as { error: HlsPlaybackError }).error).toMatchObject({ kind: 'network', status: 503 });
  });

  it('a buffered fragment resets the recovery budget', async () => {
    const { hls, errors } = await playingHls();
    for (let i = 0; i < 5; i++) {
      hls.error({ type: 'networkError', details: 'fragLoadError', fatal: true, response: { code: 502 } });
      await vi.advanceTimersByTimeAsync(8000);
      hls.emit(FakeHls.Events.FRAG_BUFFERED);
    }
    expect(errors()).toHaveLength(0);
    expect(hls.startLoadCalls).toBe(5);
  });

  it('410 (session ended on the server): asks the server why before reporting, without retrying', async () => {
    let release!: () => void;
    const confirmStreamError = vi.fn(() => new Promise<void>((resolve) => (release = resolve)));
    const { hls, errors } = await playingHls({ confirmStreamError });
    hls.error({ type: 'networkError', details: 'fragLoadError', fatal: true, response: { code: 410 } });
    await flush();
    expect(confirmStreamError).toHaveBeenCalledTimes(1);
    expect(hls.startLoadCalls).toBe(0);
    expect(errors()).toHaveLength(0);
    release();
    await flush();
    expect(errors()).toHaveLength(1);
    expect((errors()[0] as { error: HlsPlaybackError }).error.status).toBe(410);
  });

  it('a deferred 410 error of a stream that was replaced meanwhile is dropped', async () => {
    let release!: () => void;
    const confirmStreamError = vi.fn(() => new Promise<void>((resolve) => (release = resolve)));
    const { hls, adapter, errors } = await playingHls({ confirmStreamError });
    hls.error({ type: 'networkError', details: 'fragLoadError', fatal: true, response: { code: 410 } });
    await flush();
    adapter.unload!(); // the heartbeat answered "stop": the controller released the player
    release();
    await flush();
    expect(errors()).toHaveLength(0);
  });

  it('says "reconnecting" while requests fail and gives up after the stall timeout', async () => {
    const { hls, adapter, errors } = await playingHls();
    const trouble: boolean[] = [];
    adapter.subscribeNetworkTrouble((t) => trouble.push(t));
    hls.error({ type: 'networkError', details: 'fragLoadError', fatal: false, response: { code: 0 } });
    expect(trouble).toEqual([false, true]);
    await vi.advanceTimersByTimeAsync(19_000);
    expect(errors()).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1000);
    expect(errors()).toHaveLength(1);
    expect((errors()[0] as { error: HlsPlaybackError }).error.details).toBe('stalled');
    expect(trouble.at(-1)).toBe(false);
  });

  it('media arriving again clears the trouble; offline, hls.js waits for the connection itself', async () => {
    const { hls, adapter, errors } = await playingHls();
    const trouble: boolean[] = [];
    adapter.subscribeNetworkTrouble((t) => trouble.push(t));
    hls.error({ type: 'networkError', details: 'fragLoadError', fatal: false });
    hls.emit(FakeHls.Events.FRAG_BUFFERED);
    expect(trouble).toEqual([false, true, false]);

    vi.stubGlobal('navigator', { ...navigator, onLine: false });
    hls.error({ type: 'networkError', details: 'fragLoadError', fatal: false });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(errors()).toHaveLength(0);
  });

  it('offline: a fatal network error is reported at once (no reload attempts)', async () => {
    const { hls, errors } = await playingHls();
    vi.stubGlobal('navigator', { ...navigator, onLine: false });
    hls.error({ type: 'networkError', details: 'fragLoadError', fatal: true, response: { code: 0 } });
    expect(hls.startLoadCalls).toBe(0);
    expect(errors()).toHaveLength(1);
  });

  it('the retry policy gives up quickly while offline and keeps the default otherwise', () => {
    const policy = (HLS_CONFIG.fragLoadPolicy as { default: { errorRetry: { shouldRetry: Function } } }).default
      .errorRetry;
    expect(policy.shouldRetry(null, 0, false, undefined, true)).toBe(true);
    expect(policy.shouldRetry(null, 4, false, undefined, true)).toBe(true);
    expect(policy.shouldRetry(null, 4, false, undefined, false)).toBe(false);
    vi.stubGlobal('navigator', { ...navigator, onLine: false });
    expect(policy.shouldRetry(null, 1, false, undefined, true)).toBe(true);
    expect(policy.shouldRetry(null, 2, false, undefined, true)).toBe(false);
  });
});

describe('element errors', () => {
  it('a network error of the element waits for confirmStreamError; other errors pass at once', async () => {
    let release!: () => void;
    const confirmStreamError = vi.fn(() => new Promise<void>((resolve) => (release = resolve)));
    const video = makeVideo();
    const adapter = createWebPlayerAdapter(video, { loadHls, preferNativeHls: false, confirmStreamError });
    const events: PlayerEvent[] = [];
    adapter.subscribe((e) => events.push(e));
    const loading = adapter.load('http://nas/file', 0, 'video/mp4');
    metadata(video);
    await loading;

    Object.defineProperty(video, 'error', { value: { code: 2 }, configurable: true });
    video.dispatchEvent(new Event('error'));
    await flush();
    expect(confirmStreamError).toHaveBeenCalled();
    expect(events.filter((e) => e.type === 'error')).toHaveLength(0);
    release();
    await flush();
    expect(events.filter((e) => e.type === 'error')).toHaveLength(1);

    Object.defineProperty(video, 'error', { value: { code: 3 }, configurable: true });
    video.dispatchEvent(new Event('error'));
    expect(events.filter((e) => e.type === 'error')).toHaveLength(2);
  });

  it('forwards the player events the controller needs', async () => {
    const { video, events } = await playingHls();
    video.fake.currentTime = 4.2;
    video.dispatchEvent(new Event('timeupdate'));
    video.dispatchEvent(new Event('waiting'));
    video.dispatchEvent(new Event('ended'));
    expect(events).toEqual(
      expect.arrayContaining([
        { type: 'timeupdate', positionMs: 4200 },
        { type: 'buffering', buffering: true },
        { type: 'ended' },
      ]),
    );
  });
});

// ---- subtitles ----------------------------------------------------------------------------------------------

describe('subtitles drawn by the page', () => {
  const english = { id: 'sub-en', url: 'http://nas/subs/en.vtt?token=t', language: 'en', label: 'English' };

  it('keeps the side-loaded track hidden and hands its active cues to the page', async () => {
    const { video, adapter } = await playingHls();
    const seen: string[][] = [];
    adapter.subscribeCues((lines) => seen.push(lines));
    adapter.setSubtitleTrack!(english);
    const el = video.querySelector('track')!;
    expect(el.getAttribute('src')).toBe(english.url);
    const track = el.track as unknown as FakeTextTrack;
    expect(track.mode).toBe('hidden');
    track.setActive(['<i>Keep the light on</i>', 'until I get back.']);
    expect(seen.at(-1)).toEqual(['Keep the light on', 'until I get back.']);
    track.setActive([]);
    expect(seen.at(-1)).toEqual([]);
  });

  it('turning subtitles off removes the track and clears the lines', async () => {
    const { video, adapter } = await playingHls();
    const seen: string[][] = [];
    adapter.subscribeCues((lines) => seen.push(lines));
    adapter.setSubtitleTrack!(english);
    (video.querySelector('track')!.track as unknown as FakeTextTrack).setActive(['Hello']);
    adapter.setSubtitleTrack!(null);
    expect(video.querySelector('track')).toBeNull();
    expect(seen.at(-1)).toEqual([]);
  });

  it('native rendering (iOS fullscreen) shows the track and stops the page lines', async () => {
    const { video, adapter } = await playingHls();
    const seen: string[][] = [];
    adapter.subscribeCues((lines) => seen.push(lines));
    adapter.setSubtitleTrack!(english);
    const track = video.querySelector('track')!.track as unknown as FakeTextTrack;
    track.setActive(['Hello']);
    adapter.setNativeCueRendering(true);
    expect(track.mode).toBe('showing');
    expect(seen.at(-1)).toEqual([]);
    adapter.setNativeCueRendering(false);
    expect(track.mode).toBe('hidden');
    expect(seen.at(-1)).toEqual(['Hello']);
  });

  it('a reload renders the selected track again for the new stream', async () => {
    const { video, adapter } = await playingHls();
    adapter.setSubtitleTrack!(english);
    const loading = adapter.load('http://nas/other.m3u8', 10_000, HLS);
    await flush();
    metadata(video);
    await loading;
    const tracksNow = video.querySelectorAll('track');
    expect(tracksNow).toHaveLength(1);
    expect((tracksNow[0]!.track as unknown as FakeTextTrack).mode).toBe('hidden');
  });

  it('cueLines strips WebVTT markup and decodes entities', () => {
    expect(cueLines({ text: '<c.yellow>Fish &amp; chips</c>\n<00:00:01.000>&lt;3 &gt; all' })).toEqual([
      'Fish & chips',
      '<3 > all',
    ]);
    expect(cueLines({ text: '  \n' })).toEqual([]);
    expect(cueLines({})).toEqual([]);
  });
});

describe('createHlsAttacher', () => {
  it('the cleanup before hls.js finished loading never attaches it', async () => {
    let resolve!: (value: HlsConstructorLike) => void;
    const attach = createHlsAttacher({ loadHls: () => new Promise((r) => (resolve = r)) });
    const video = makeVideo();
    const cleanup = attach(video, 'http://nas/master.m3u8', vi.fn());
    cleanup?.();
    resolve(FakeHls as unknown as HlsConstructorLike);
    await flush();
    expect(FakeHls.instances).toHaveLength(0);
  });
});
