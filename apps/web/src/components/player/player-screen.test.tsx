import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Episode, PlaybackInfo, TitleDetail } from '@viaucloudy/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeApi, Reply } from '../../../test/fake-api';
import { kidsProfile, makeMe } from '../../../test/fixtures';
import { navigation, setLocation } from '../../../test/navigation';
import { renderApp } from '../../../test/render';
import { backTarget, parseStartSeconds, PlayerScreen, requestFromUrl } from './player-screen';

const TITLE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const EP1 = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1';
const EP2 = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2';
const SESSION = '55555555-5555-4555-8555-555555555551';

function episode(id: string, n: number, overrides: Partial<Episode> = {}): Episode {
  return {
    id,
    titleId: TITLE,
    seasonNumber: 1,
    episodeNumber: n,
    name: n === 1 ? 'The Dark Lamp' : 'Logbook',
    overview: 'A keeper and a storm.',
    airDate: null,
    runtimeMinutes: 24,
    still: null,
    available: true,
    progress: null,
    positionMs: null,
    completed: false,
    ...overrides,
  };
}

function detail(): TitleDetail {
  return {
    id: TITLE,
    type: 'show',
    title: 'The Lantern Keepers',
    year: 2024,
    maturityLevel: 13,
    contentRating: 'TV-14',
    runtimeMinutes: null,
    seasonCount: 1,
    genres: ['Drama'],
    images: { poster: null, backdrop: null, thumb: null, logo: null },
    badge: null,
    addedAt: '2026-01-01T00:00:00.000Z',
    overview: null,
    tagline: null,
    originalTitle: null,
    releaseDate: null,
    endDate: null,
    status: null,
    countries: [],
    studios: [],
    voteAverage: null,
    trailerYoutubeKey: null,
    cast: [],
    crew: [],
    seasons: [{ id: 'ssssssss-ssss-4sss-8sss-sssssssssss1', seasonNumber: 1, name: 'Season 1', episodeCount: 2, airDate: null, poster: null }],
    playTarget: null,
    userState: { inMyList: false, rating: null, progress: null },
    availableQualities: ['480p', '720p', '1080p'],
    audioLanguages: ['en'],
    subtitleLanguages: ['en'],
    collections: [],
  };
}

function info(overrides: Partial<PlaybackInfo> = {}): PlaybackInfo {
  return {
    sessionId: SESSION,
    method: 'direct_play',
    streamType: 'file',
    streamUrl: `/api/v1/stream/${SESSION}/file?token=t`,
    mimeType: 'video/mp4',
    streamToken: 't',
    mediaFileId: '66666666-6666-4666-8666-666666666666',
    durationMs: 60_000,
    startPositionMs: 0,
    quality: '1080p',
    title: { id: TITLE, title: 'The Lantern Keepers', type: 'show', logo: null, backdrop: null },
    episode: { ...episode(EP1, 1), label: 'S1:E1' },
    audioTracks: [
      { index: 1, language: 'en', label: 'English (Stereo, AAC)', codec: 'aac', channels: 2, isDefault: true },
      { index: 2, language: 'fr', label: 'French (Stereo, AAC)', codec: 'aac', channels: 2, isDefault: false },
    ],
    subtitleTracks: [
      { id: 'sub-en', kind: 'external', language: 'en', label: 'English', isForced: false, isHearingImpaired: false, url: '/api/v1/stream/s/subtitles/sub-en.vtt?token=t', requiresBurnIn: false },
    ],
    selectedAudioIndex: 1,
    selectedSubtitleId: null,
    markers: { introStartMs: 2000, introEndMs: 10_000, creditsStartMs: 50_000 },
    nextEpisode: { titleId: TITLE, episodeId: EP2, seasonNumber: 1, episodeNumber: 2, name: 'Logbook', still: null, runtimeMinutes: 24, label: 'S1:E2' },
    heartbeatIntervalMs: 10_000,
    ...overrides,
  };
}

function playerApi(start: (body: Record<string, unknown>) => unknown = () => info()) {
  return new FakeApi()
    .on('GET', `/titles/${TITLE}`, () => detail())
    .on('GET', `/titles/${TITLE}/seasons/1`, () => ({ season: detail().seasons[0], episodes: [episode(EP1, 1, { progress: 0.4, positionMs: 20_000 }), episode(EP2, 2)] }))
    .on('POST', '/playback/start', ({ body }) => start(body as Record<string, unknown>))
    .on('POST', `/playback/${SESSION}/progress`, () => ({ ok: true }))
    .on('POST', `/playback/${SESSION}/stop`, () => ({ ok: true, nextEpisode: null }))
    .on('POST', `/playback/${SESSION}/switch`, ({ body }) => {
      const b = body as { maxQuality?: string; audioStreamIndex?: number };
      return info({
        method: b.maxQuality === '480p' ? 'transcode' : 'direct_play',
        quality: (b.maxQuality as PlaybackInfo['quality']) ?? '1080p',
        streamType: b.maxQuality === '480p' ? 'hls' : 'file',
        streamUrl: b.maxQuality === '480p' ? `/api/v1/stream/${SESSION}/master.m3u8?token=t2` : info().streamUrl,
        mimeType: b.maxQuality === '480p' ? 'application/vnd.apple.mpegurl' : 'video/mp4',
        selectedAudioIndex: b.audioStreamIndex ?? 1,
      });
    })
    .on('GET', `/playback/next/${TITLE}`, () => info().nextEpisode);
}

const starts = (api: FakeApi) => api.calls.filter((c) => c.method === 'POST' && c.path === '/playback/start');

// jsdom has no media pipeline: the element answers like a browser that loaded the file.
const media = new WeakMap<HTMLMediaElement, { paused: boolean; time: number }>();
const stateOf = (el: HTMLMediaElement) => {
  let s = media.get(el);
  if (!s) media.set(el, (s = { paused: true, time: 0 }));
  return s;
};

beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(function (this: HTMLMediaElement) {
    queueMicrotask(() => {
      Object.defineProperty(this, 'duration', { value: 60, configurable: true });
      this.dispatchEvent(new Event('durationchange'));
      this.dispatchEvent(new Event('loadedmetadata'));
    });
  });
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
    stateOf(this).paused = false;
    this.dispatchEvent(new Event('playing'));
    return Promise.resolve();
  });
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (this: HTMLMediaElement) {
    stateOf(this).paused = true;
    this.dispatchEvent(new Event('pause'));
  });
  vi.spyOn(HTMLMediaElement.prototype, 'paused', 'get').mockImplementation(function (this: HTMLMediaElement) {
    return stateOf(this).paused;
  });
  vi.spyOn(HTMLMediaElement.prototype, 'currentTime', 'get').mockImplementation(function (this: HTMLMediaElement) {
    return stateOf(this).time;
  });
  vi.spyOn(HTMLMediaElement.prototype, 'currentTime', 'set').mockImplementation(function (this: HTMLMediaElement, v: number) {
    stateOf(this).time = v;
  });
  vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue('');
});
afterEach(() => {
  vi.restoreAllMocks();
});

async function renderPlayer(url: string, api = playerApi(), me = makeMe()) {
  setLocation(url);
  const result = renderApp(<PlayerScreen titleId={TITLE} />, { me, api });
  await waitFor(() => expect(starts(api).length).toBeGreaterThan(0));
  return result;
}

describe('URL contract', () => {
  it('parses ?t= seconds', () => {
    expect(parseStartSeconds(null)).toBeNull();
    expect(parseStartSeconds('')).toBeNull();
    expect(parseStartSeconds('0')).toBe(0);
    expect(parseStartSeconds('95')).toBe(95);
    expect(parseStartSeconds('-3')).toBeNull();
    expect(parseStartSeconds('1e3')).toBeNull();
    expect(parseStartSeconds('abc')).toBeNull();
  });

  it('builds the start request', () => {
    expect(requestFromUrl(TITLE, null, null)).toEqual({ titleId: TITLE });
    expect(requestFromUrl(TITLE, EP1, '0')).toEqual({ titleId: TITLE, episodeId: EP1, fromBeginning: true });
    expect(requestFromUrl(TITLE, EP1, '95')).toEqual({ titleId: TITLE, episodeId: EP1, startPositionMs: 95_000 });
  });

  it('starts the ?episode at ?t and shows what is playing', async () => {
    const { api } = await renderPlayer(`/watch/${TITLE}?episode=${EP1}&t=95&from=%2Fbrowse`);
    expect(starts(api)[0]!.body).toMatchObject({ titleId: TITLE, episodeId: EP1, startPositionMs: 95_000 });
    expect(await screen.findByRole('heading', { name: 'The Lantern Keepers' })).toBeInTheDocument();
    expect(screen.getByText('S1:E1 · The Dark Lamp')).toBeInTheDocument();
  });

  it('without ?episode / ?t the server resumes the right episode', async () => {
    const { api } = await renderPlayer(`/watch/${TITLE}`);
    expect(starts(api)[0]!.body).not.toHaveProperty('episodeId');
    expect(starts(api)[0]!.body).not.toHaveProperty('startPositionMs');
  });

  it('back goes to ?from, else to the title page', async () => {
    const user = userEvent.setup();
    await renderPlayer(`/watch/${TITLE}?from=%2Fsearch%3Fq%3Dlantern`);
    await user.click(await screen.findByRole('button', { name: 'Go back' }));
    expect(navigation.router.replace).toHaveBeenCalledWith('/search?q=lantern');
  });

  it('?t= is taken out of the address once read: a reload resumes from the saved progress', async () => {
    const { api } = await renderPlayer(`/watch/${TITLE}?episode=${EP1}&t=95&from=%2Fbrowse`);
    expect(starts(api)[0]!.body).toMatchObject({ startPositionMs: 95_000 });
    expect(window.location.search).toBe(`?episode=${EP1}&from=%2Fbrowse`);
  });

  it('?t survives a start that is cancelled and made again (React development double effects)', async () => {
    const api = playerApi();
    setLocation(`/watch/${TITLE}?episode=${EP1}&t=95`);
    // Strict mode at the root, as `next dev` renders: effects run, clean up (stopping the controller) and run again.
    renderApp(<PlayerScreen titleId={TITLE} />, { api, me: makeMe(), reactStrictMode: true });
    await waitFor(() => expect(starts(api).length).toBeGreaterThan(0));
    await waitFor(() => expect(HTMLMediaElement.prototype.play).toHaveBeenCalled());
    for (const start of starts(api)) expect(start.body).toMatchObject({ episodeId: EP1, startPositionMs: 95_000 });
    expect(window.location.search).toBe(`?episode=${EP1}`);
  });

  it('?from never points at another player page', async () => {
    expect(backTarget('/browse')).toBe('/browse');
    expect(backTarget('/title/x?season=2')).toBe('/title/x?season=2');
    expect(backTarget('/watch/x')).toBeNull();
    expect(backTarget('/Watch/x?from=%2Fbrowse')).toBeNull();
    expect(backTarget('/watch')).toBeNull();
    expect(backTarget('https://evil.example')).toBeNull();
    expect(backTarget('//evil.example')).toBeNull();
    const user = userEvent.setup();
    await renderPlayer(`/watch/${TITLE}?from=${encodeURIComponent(`/watch/${TITLE}`)}`);
    await user.click(await screen.findByRole('button', { name: /^Back to The Lantern Keepers/ }));
    expect(navigation.router.replace).toHaveBeenCalledWith(`/title/${TITLE}`);
  });

  it('Back goes home when this profile cannot see the title (its page would only say "not available")', async () => {
    const user = userEvent.setup();
    const api = playerApi(() => {
      throw Reply.error(403, 'maturity_restricted');
    }).on('GET', `/titles/${TITLE}`, () => {
      throw Reply.error(404, 'not_found');
    });
    await renderPlayer(`/watch/${TITLE}`, api);
    const overlay = await screen.findByRole('alertdialog', { name: 'Not available on this profile' });
    await user.click(await within(overlay).findByRole('button', { name: 'Back to browsing' }));
    expect(navigation.router.replace).toHaveBeenCalledWith('/browse');
  });

  it('an unsafe ?from is ignored', async () => {
    const user = userEvent.setup();
    await renderPlayer(`/watch/${TITLE}?from=https%3A%2F%2Fevil.example`);
    await user.click(await screen.findByRole('button', { name: /^Back to The Lantern Keepers/ }));
    expect(navigation.router.replace).toHaveBeenCalledWith(`/title/${TITLE}`);
  });
});

describe('controls', () => {
  it('plays once loaded; Space / k toggle, arrows seek', async () => {
    await renderPlayer(`/watch/${TITLE}?episode=${EP1}`);
    const video = document.querySelector('video')!;
    await waitFor(() => expect(HTMLMediaElement.prototype.play).toHaveBeenCalled());
    // The bar's button (and the touch-screen one, hidden by CSS on mouse devices).
    expect(screen.getAllByRole('button', { name: 'Pause' }).length).toBeGreaterThan(0);
    fireEvent.keyDown(document.body, { key: 'k' });
    expect(HTMLMediaElement.prototype.pause).toHaveBeenCalled();
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Play' }).length).toBeGreaterThan(0));
    stateOf(video).time = 20;
    fireEvent.keyDown(document.body, { key: 'ArrowRight' });
    expect(video.currentTime).toBe(30);
    fireEvent.keyDown(document.body, { key: 'j' });
    expect(video.currentTime).toBe(20);
  });

  it('c side-loads the subtitles (no stream reload); the menu switches audio through the server', async () => {
    const user = userEvent.setup();
    const { api } = await renderPlayer(`/watch/${TITLE}?episode=${EP1}`);
    await waitFor(() => expect(HTMLMediaElement.prototype.play).toHaveBeenCalled());
    fireEvent.keyDown(document.body, { key: 'c' });
    await waitFor(() => expect(document.querySelector('video track')).not.toBeNull());
    expect(document.querySelector('video track')!.getAttribute('src')).toContain('/subtitles/sub-en.vtt');
    expect(api.calls.some((c) => c.path.endsWith('/switch'))).toBe(false);

    await user.click(screen.getByRole('button', { name: 'Audio and subtitles' }));
    await user.click(await screen.findByRole('menuitemradio', { name: 'French (Stereo, AAC)' }));
    await waitFor(() => expect(api.calls.some((c) => c.path.endsWith('/switch'))).toBe(true));
    expect(api.calls.find((c) => c.path.endsWith('/switch'))!.body).toMatchObject({ audioStreamIndex: 2 });
  });

  it('quality: Auto + the title’s qualities within the plan; a cap is sent as maxQuality', async () => {
    const user = userEvent.setup();
    const { api } = await renderPlayer(`/watch/${TITLE}?episode=${EP1}`, playerApi(), makeMe({ entitlements: { maxQuality: '720p', planName: 'Basic' } }));
    await waitFor(() => expect(HTMLMediaElement.prototype.play).toHaveBeenCalled());
    await user.click(screen.getByRole('button', { name: 'Quality: Auto' }));
    const menu = await screen.findByRole('menu');
    expect(within(menu).getAllByRole('menuitemradio').map((i) => i.textContent)).toEqual([
      expect.stringContaining('Auto'),
      'HD (720p)',
      'SD (480p)',
    ]);
    expect(menu).toHaveTextContent('Your Basic plan streams up to HD (720p).');
    await user.click(within(menu).getByRole('menuitemradio', { name: 'SD (480p)' }));
    await waitFor(() => expect(api.calls.some((c) => c.path.endsWith('/switch'))).toBe(true));
    expect(api.calls.find((c) => c.path.endsWith('/switch'))!.body).toMatchObject({ maxQuality: '480p' });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Quality: SD' })).toBeInTheDocument());
  });

  it('the episodes panel switches episodes without leaving the page', async () => {
    const user = userEvent.setup();
    const { api } = await renderPlayer(`/watch/${TITLE}?episode=${EP1}&from=%2Fbrowse`);
    await waitFor(() => expect(HTMLMediaElement.prototype.play).toHaveBeenCalled());
    await user.click(screen.getByRole('button', { name: 'Episodes' }));
    const panel = await screen.findByRole('dialog', { name: 'Episodes' });
    const current = await within(panel).findByRole('button', { current: true });
    expect(current).toHaveTextContent('Now playing');
    await user.click(within(panel).getByRole('button', { name: /2\. Logbook/ }));
    await waitFor(() => expect(starts(api)).toHaveLength(2));
    expect(starts(api)[1]!.body).toMatchObject({ titleId: TITLE, episodeId: EP2 });
    expect(window.location.search).toBe(`?episode=${EP2}&from=%2Fbrowse`);
    expect(navigation.router.push).not.toHaveBeenCalled();
  });

  it('n plays the next episode', async () => {
    const { api } = await renderPlayer(`/watch/${TITLE}?episode=${EP1}`);
    await waitFor(() => expect(HTMLMediaElement.prototype.play).toHaveBeenCalled());
    await act(async () => {
      fireEvent.keyDown(document.body, { key: 'n' });
    });
    await waitFor(() => expect(starts(api)).toHaveLength(2));
    expect(starts(api)[1]!.body).toMatchObject({ episodeId: EP2 });
  });

  it('offers "Start over" after resuming', async () => {
    const user = userEvent.setup();
    await renderPlayer(
      `/watch/${TITLE}?episode=${EP1}`,
      playerApi(() =>
        info({
          startPositionMs: 754_000,
          durationMs: 1_500_000,
          markers: { introStartMs: 2000, introEndMs: 10_000, creditsStartMs: 1_400_000 },
        }),
      ),
    );
    const startOver = await screen.findByRole('button', { name: 'Start over' });
    expect(startOver.parentElement).toHaveTextContent('Resumed at 12:34');
    stateOf(document.querySelector('video')!).time = 760;
    await user.click(startOver);
    expect(document.querySelector('video')!.currentTime).toBe(0);
    expect(screen.queryByRole('button', { name: 'Start over' })).not.toBeInTheDocument();
  });
});

describe('errors', () => {
  it('a malformed or unknown title: "not available", one way out (no retry, no second Back to the same page)', async () => {
    const api = playerApi(() => {
      throw new Reply(400, { error: { code: 'validation_failed', message: 'Request validation failed' } });
    }).on('GET', `/titles/${TITLE}`, () => {
      throw Reply.error(400, 'validation_failed');
    });
    await renderPlayer(`/watch/${TITLE}`, api);
    const overlay = await screen.findByRole('alertdialog', { name: 'This title isn’t available' });
    await waitFor(() => expect(within(overlay).queryByRole('button')).not.toBeInTheDocument());
    const browse = within(overlay).getByRole('link', { name: 'Browse titles' });
    expect(browse).toHaveAttribute('href', '/browse');
    // The overlay's main action takes the focus, also when it is a link.
    await waitFor(() => expect(browse).toHaveFocus());
  });

  it('an episode that is gone: offers the show (the server picks the episode) instead of a dead end', async () => {
    const api = playerApi(() => {
      throw Reply.error(404, 'not_found', 'Episode not found');
    });
    await renderPlayer(`/watch/${TITLE}?episode=${EP2}&from=%2Fbrowse`, api);
    const overlay = await screen.findByRole('alertdialog', { name: 'This episode isn’t available' });
    const show = await within(overlay).findByRole('link', { name: 'Watch The Lantern Keepers' });
    expect(show).toHaveAttribute('href', `/watch/${TITLE}?from=%2Fbrowse`);
    expect(within(overlay).getByRole('button', { name: 'Go back' })).toBeInTheDocument();
  });

  it('the Back label follows the title once its details arrive after the error', async () => {
    let release!: () => void;
    const loaded = new Promise<void>((resolve) => {
      release = resolve;
    });
    const api = playerApi(() => {
      throw Reply.error(500, 'transcode_failed');
    }).on('GET', `/titles/${TITLE}`, async () => {
      await loaded;
      return detail();
    });
    await renderPlayer(`/watch/${TITLE}?episode=${EP1}`, api);
    const overlay = await screen.findByRole('alertdialog', { name: 'We couldn’t prepare this video' });
    expect(within(overlay).getByRole('button', { name: 'Back' })).toBeInTheDocument();
    await act(async () => {
      release();
    });
    expect(await within(overlay).findByRole('button', { name: 'Back to The Lantern Keepers' })).toBeInTheDocument();
  });

  it('kids: the restricted-title overlay focuses its way out', async () => {
    const api = playerApi(() => {
      throw Reply.error(403, 'maturity_restricted');
    });
    await renderPlayer(`/watch/${TITLE}`, api, makeMe({ profile: kidsProfile() }));
    const overlay = await screen.findByRole('alertdialog', { name: 'Not available on this profile' });
    const out = within(overlay).getByRole('link', { name: 'Find something else' });
    expect(out).toHaveAttribute('href', '/kids');
    await waitFor(() => expect(out).toHaveFocus());
  });

  it('stream limit: shows who is watching and links to the devices page; Try again starts again', async () => {
    const user = userEvent.setup();
    let calls = 0;
    const api = playerApi(() => {
      calls++;
      if (calls === 1) {
        throw new Reply(409, {
          error: {
            code: 'stream_limit_reached',
            message: 'limit',
            details: {
              maxStreams: 1,
              activeSessions: [{ deviceName: 'Kitchen tablet', profileName: 'Basil', titleName: 'Copperline' }],
            },
          },
        });
      }
      return info();
    });
    await renderPlayer(`/watch/${TITLE}`, api);
    const overlay = await screen.findByRole('alertdialog', { name: 'Too many screens are watching' });
    expect(overlay).toHaveTextContent('Kitchen tablet');
    expect(overlay).toHaveTextContent('Basil · watching Copperline');
    expect(within(overlay).getByRole('link', { name: 'Manage devices' })).toHaveAttribute('href', '/account/devices');
    await user.click(within(overlay).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(starts(api)).toHaveLength(2));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
  });

  it('maturity restricted: switch profile and come back to this title', async () => {
    const api = playerApi(() => {
      throw Reply.error(403, 'maturity_restricted');
    });
    await renderPlayer(`/watch/${TITLE}?episode=${EP1}`, api);
    const overlay = await screen.findByRole('alertdialog', { name: 'Not available on this profile' });
    expect(within(overlay).getByRole('link', { name: 'Switch profile' })).toHaveAttribute(
      'href',
      `/profiles?next=${encodeURIComponent(`/watch/${TITLE}?episode=${EP1}`)}`,
    );
  });

  it('a heartbeat answered "stop" shows why (stopped by the server owner)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const api = playerApi();
      api.on('POST', `/playback/${SESSION}/progress`, () => ({ ok: true, stop: { reason: 'killed_by_admin' } }));
      await renderPlayer(`/watch/${TITLE}?episode=${EP1}`, api);
      await waitFor(() => expect(HTMLMediaElement.prototype.play).toHaveBeenCalled());
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });
      const overlay = await screen.findByRole('alertdialog', { name: 'Playback was stopped' });
      expect(overlay).toHaveTextContent('The server owner stopped this stream');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('end of the video and floating actions', () => {
  const movie = () =>
    info({
      title: { id: TITLE, title: 'The Lantern Keepers', type: 'movie', logo: null, backdrop: null },
      episode: null,
      nextEpisode: null,
      markers: { introStartMs: null, introEndMs: null, creditsStartMs: null },
    });

  it('the end screen covers the picture: opaque, and the controls behind it are out of reach', async () => {
    const user = userEvent.setup();
    const api = playerApi(() => movie()).on('GET', `/playback/next/${TITLE}`, () => null);
    await renderPlayer(`/watch/${TITLE}`, api);
    await waitFor(() => expect(HTMLMediaElement.prototype.play).toHaveBeenCalled());
    const footer = screen.getByRole('contentinfo', { name: 'Player controls' });
    expect(footer).not.toHaveAttribute('inert');
    await act(async () => {
      document.querySelector('video')!.dispatchEvent(new Event('ended'));
    });
    const replay = await screen.findByRole('button', { name: 'Watch again' });
    expect(replay.closest('.absolute.inset-0')).toHaveClass('bg-black');
    expect(footer).toHaveAttribute('inert');
    expect(document.querySelector('header')).toHaveAttribute('inert');
    await user.click(replay);
    await waitFor(() => expect(starts(api)).toHaveLength(2));
    await waitFor(() => expect(footer).not.toHaveAttribute('inert'));
  });

  it('"Start over" is about the beginning: not offered when resuming in the credits', async () => {
    const api = playerApi(() => info({ startPositionMs: 52_000 }));
    await renderPlayer(`/watch/${TITLE}?episode=${EP1}`, api);
    await screen.findByRole('region', { name: 'Up next' });
    expect(screen.queryByRole('button', { name: 'Start over' })).not.toBeInTheDocument();
  });

  it('on phones the "Start over" chip gives way to another floating action (Skip intro)', async () => {
    const api = playerApi(() => info({ startPositionMs: 6000 }));
    await renderPlayer(`/watch/${TITLE}?episode=${EP1}`, api);
    await screen.findByRole('button', { name: 'Skip intro' });
    const chip = (await screen.findByRole('button', { name: 'Start over' })).closest('.absolute');
    expect(chip).toHaveClass('max-sm:hidden');
  });
});
