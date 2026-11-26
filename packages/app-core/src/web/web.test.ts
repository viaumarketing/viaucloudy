import { describe, expect, it, vi } from 'vitest';
import type { PlayerEvent } from '../playback/adapter';
import { createVideoElementAdapter } from './videoAdapter';
import { documentVisibility } from './visibility';

function videoElement(nativeHls = false) {
  const video = document.createElement('video');
  video.canPlayType = (type: string) =>
    nativeHls && type === 'application/vnd.apple.mpegurl' ? 'maybe' : '';
  video.load = vi.fn();
  video.play = vi.fn(async () => undefined);
  video.pause = vi.fn();
  return video;
}

describe('createVideoElementAdapter', () => {
  it('direct-plays a file and seeks to the start position once metadata is loaded', async () => {
    const video = videoElement();
    const adapter = createVideoElementAdapter(video);
    const loading = adapter.load(
      'https://watch.example.test/api/v1/stream/s/file?token=t',
      90_000,
      'video/mp4',
    );
    expect(video.getAttribute('src')).toBe('https://watch.example.test/api/v1/stream/s/file?token=t');
    expect(video.load).toHaveBeenCalled();
    video.dispatchEvent(new Event('loadedmetadata'));
    await loading;
    expect(adapter.getPositionMs()).toBe(90_000);
  });

  it('uses native HLS where available, else the attacher (and fails without one)', async () => {
    const safari = videoElement(true);
    const native = createVideoElementAdapter(safari, { attachHls: vi.fn() });
    const a = native.load('https://x.test/master.m3u8', 0, 'application/vnd.apple.mpegurl');
    expect(safari.getAttribute('src')).toBe('https://x.test/master.m3u8');
    safari.dispatchEvent(new Event('loadedmetadata'));
    await a;

    const chrome = videoElement();
    const detach = vi.fn();
    const attachHls = vi.fn(() => detach);
    const viaHls = createVideoElementAdapter(chrome, { attachHls });
    const b = viaHls.load('https://x.test/master.m3u8', 0, 'application/vnd.apple.mpegurl');
    expect(attachHls).toHaveBeenCalledWith(chrome, 'https://x.test/master.m3u8', expect.any(Function));
    chrome.dispatchEvent(new Event('loadedmetadata'));
    await b;
    viaHls.unload!();
    expect(detach).toHaveBeenCalled();

    await expect(
      createVideoElementAdapter(videoElement()).load('https://x.test/m.m3u8', 0, 'application/x-mpegURL'),
    ).rejects.toThrow(/HLS/);
  });

  it('rejects the load on a media error and reports fatal HLS errors as events', async () => {
    const video = videoElement();
    const adapter = createVideoElementAdapter(video);
    const failing = adapter.load('https://x.test/file', 0, 'video/mp4');
    video.dispatchEvent(new Event('error'));
    await expect(failing).rejects.toBeDefined();

    let fatal: (error: unknown) => void = () => undefined;
    const hlsAdapter = createVideoElementAdapter(videoElement(), {
      attachHls: (_v, _u, onFatal) => void (fatal = onFatal),
    });
    const events: PlayerEvent[] = [];
    hlsAdapter.subscribe((e) => events.push(e));
    const loading = hlsAdapter.load('https://x.test/m.m3u8', 0, 'application/vnd.apple.mpegurl');
    fatal(new Error('manifest failed'));
    await expect(loading).rejects.toThrow('manifest failed');
    expect(events).toEqual([{ type: 'error', error: new Error('manifest failed') }]);
  });

  it('settles a load superseded by another load or by unload() (no dangling listeners)', async () => {
    const video = videoElement();
    const adapter = createVideoElementAdapter(video);
    const first = adapter.load('https://x.test/a.mp4', 10_000, 'video/mp4');
    const second = adapter.load('https://x.test/b.mp4', 20_000, 'video/mp4');
    await expect(first).rejects.toMatchObject({ name: 'AbortError' });
    video.dispatchEvent(new Event('loadedmetadata'));
    await second;
    expect(adapter.getPositionMs()).toBe(20_000);

    const third = adapter.load('https://x.test/c.mp4', 0, 'video/mp4');
    adapter.unload!();
    await expect(third).rejects.toMatchObject({ name: 'AbortError' });
    // A late event of the replaced source changes nothing.
    video.currentTime = 5;
    video.dispatchEvent(new Event('loadedmetadata'));
    expect(adapter.getPositionMs()).toBe(5_000);
  });

  it('maps element events to player events while subscribed', () => {
    const video = videoElement();
    const adapter = createVideoElementAdapter(video);
    const events: PlayerEvent[] = [];
    const off = adapter.subscribe((e) => events.push(e));
    video.currentTime = 12.5;
    for (const type of ['playing', 'pause', 'waiting', 'canplay', 'timeupdate', 'seeked', 'ended'])
      video.dispatchEvent(new Event(type));
    off();
    video.dispatchEvent(new Event('playing'));
    expect(events).toEqual([
      { type: 'playing' },
      { type: 'paused' },
      { type: 'buffering', buffering: true },
      { type: 'buffering', buffering: false },
      { type: 'timeupdate', positionMs: 12_500 },
      { type: 'seeked', positionMs: 12_500 },
      { type: 'ended' },
    ]);
  });

  it('side-loads a WebVTT track and removes it again', () => {
    const video = videoElement();
    const adapter = createVideoElementAdapter(video);
    adapter.setSubtitleTrack!({
      id: 'sub-en',
      url: 'https://x.test/sub-en.vtt',
      language: 'en',
      label: 'English',
    });
    const track = video.querySelector('track')!;
    expect(track).toMatchObject({
      kind: 'subtitles',
      label: 'English',
      srclang: 'en',
      src: 'https://x.test/sub-en.vtt',
    });
    adapter.setSubtitleTrack!(null);
    expect(video.querySelector('track')).toBeNull();
  });

  it('controls the element', async () => {
    const video = videoElement();
    const adapter = createVideoElementAdapter(video);
    await adapter.play();
    adapter.pause();
    adapter.seekTo(65_000);
    expect(video.play).toHaveBeenCalled();
    expect(video.pause).toHaveBeenCalled();
    expect(video.currentTime).toBe(65);
    expect(adapter.getDurationMs()).toBe(0);
    expect(adapter.isPaused()).toBe(true);
  });
});

describe('documentVisibility', () => {
  it('reports hidden on visibilitychange and pagehide', () => {
    const seen: boolean[] = [];
    const off = documentVisibility.subscribe((visible) => seen.push(visible));
    const state = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    state.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('pagehide'));
    off();
    document.dispatchEvent(new Event('visibilitychange'));
    expect(seen).toEqual([false, true, false]);
  });
});

describe('createWebTokenStorage on the server', () => {
  it('opens no BroadcastChannel without a window (Next.js SSR)', async () => {
    const { createWebTokenStorage } = await import('./tokenStorage');
    const opened = vi.fn();
    vi.stubGlobal('BroadcastChannel', opened);
    vi.stubGlobal('window', undefined);
    try {
      const storage = createWebTokenStorage();
      await storage.save({ accessToken: 'a', refreshToken: null });
      expect(storage.subscribe!(() => undefined)).toBeTypeOf('function');
      expect(opened).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
