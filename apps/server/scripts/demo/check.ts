import { createApiClient, imageUrl, type ApiClient } from '@viaucloudy/api-client';
import type { ClientCapabilitiesInput, PlaybackInfo, Profile, TitleCard } from '@viaucloudy/contracts';
import { isApiError } from './api';
import { DEMO_PASSWORD, type DemoAccount } from './catalog/accounts';

/**
 * End-to-end checks of a seeded demo server through its public HTTP API, the way a client app uses it: sign in
 * as subscribers, load the home page, open a title, start playback and fetch the stream, check the Kids
 * profile's catalog, a PIN-locked profile, a lapsed account and the artwork endpoint.
 *
 * Used by `scripts/dev-stack.sh check` (against a running stack) and by the seed's vitest test (in-process).
 * Only relies on the demo account roles, not on specific titles, so it works with any demo catalog.
 */

export interface DemoCheckResult {
  name: string;
  ok: boolean;
  detail: string;
}

export interface DemoCheckOptions {
  /** Server origin, e.g. http://localhost:4000 (no /api/v1). */
  baseUrl: string;
  accounts: DemoAccount[];
  password?: string;
  fetch?: typeof fetch;
  log?: (result: DemoCheckResult) => void;
}

/** A desktop browser: MP4/H.264/AAC direct play, HLS via MSE. */
const BROWSER: ClientCapabilitiesInput = {
  platform: 'web',
  containers: ['mp4'],
  videoCodecs: ['h264'],
  audioCodecs: ['aac', 'mp3'],
  maxResolution: { width: 1920, height: 1080 },
  supportsHls: true,
  supportsDirectPlay: true,
};

class CheckFailed extends Error {}

function expect(condition: unknown, message: string): asserts condition {
  if (!condition) throw new CheckFailed(message);
}

const DEVICE_NAME = 'ViauCloudy demo check';
const PLAN_RANK: ReadonlyArray<NonNullable<DemoAccount['plan']>> = ['basic', 'standard', 'premium'];

export async function runDemoChecks(opts: DemoCheckOptions): Promise<DemoCheckResult[]> {
  const fetchImpl = opts.fetch ?? ((...args: Parameters<typeof fetch>) => globalThis.fetch(...args));
  const password = opts.password ?? DEMO_PASSWORD;
  const origin = opts.baseUrl.replace(/\/+$/, '');
  const results: DemoCheckResult[] = [];
  const opened: ApiClient[] = [];

  const client = () => {
    const api = createApiClient({ baseUrl: origin, identity: { platform: 'web', deviceName: DEVICE_NAME, appVersion: 'check' }, fetch: fetchImpl });
    opened.push(api);
    return api;
  };
  const check = async (name: string, fn: () => Promise<string>): Promise<boolean> => {
    let result: DemoCheckResult;
    try {
      result = { name, ok: true, detail: await fn() };
    } catch (err) {
      const detail = err instanceof CheckFailed ? err.message : isApiError(err) ? `${err.status} ${err.code}: ${err.message}` : String(err);
      result = { name, ok: false, detail };
    }
    results.push(result);
    opts.log?.(result);
    return result.ok;
  };
  const account = (pick: (a: DemoAccount) => boolean, what: string): DemoAccount => {
    const found = opts.accounts.find(pick);
    if (!found) throw new CheckFailed(`the demo accounts have no ${what}`);
    return found;
  };
  /** Sign in as a demo account and select one of its profiles by name. */
  const signIn = async (a: DemoAccount, profileName: string, pin?: string): Promise<{ api: ApiClient; profile: Profile }> => {
    const api = client();
    await api.auth.login({ email: a.email, password });
    const profile = (await api.profiles.list()).find((p) => p.name === profileName);
    expect(profile, `${a.email} has no profile "${profileName}"`);
    await api.auth.selectProfile({ profileId: profile.id, pin });
    return { api, profile };
  };
  const get = async (url: string, headers: Record<string, string> = {}) => {
    const res = await fetchImpl(url.startsWith('http') ? url : `${origin}${url}`, { headers });
    return { res, body: Buffer.from(await res.arrayBuffer()) };
  };

  try {
    await check('health', async () => {
      const h = await client().system.health();
      expect(h.status === 'ok' && h.database === 'ok', `health is ${h.status}, database ${h.database}`);
      return `ok (version ${h.version})`;
    });

    // Values later checks build on (assigned inside the check callbacks).
    const found: { subscriber?: ApiClient; movie?: TitleCard } = {};
    await check('subscriber sign-in', async () => {
      // The most generous plan first: more stream slots, so a session left over by an aborted run cannot block us.
      const candidates = opts.accounts.filter((a) => a.role === 'user' && a.plan !== null && a.profiles.some((p) => p.activity && !p.pin && !p.isKids));
      const spec = candidates.sort((a, b) => PLAN_RANK.indexOf(b.plan!) - PLAN_RANK.indexOf(a.plan!))[0];
      expect(spec, 'the demo accounts have no subscriber with activity');
      const profileSpec = spec.profiles.find((p) => p.activity && !p.pin && !p.isKids)!;
      found.subscriber = (await signIn(spec, profileSpec.name)).api;
      return `${spec.email} (${spec.plan}) → profile ${profileSpec.name}`;
    });

    const api = found.subscriber;
    if (api) {
      await check('home rows', async () => {
        const home = await api.catalog.home();
        expect(home.rows.length > 0, 'home has no rows');
        const empty = home.rows.filter((r) => r.items.length === 0).map((r) => r.id);
        expect(empty.length === 0, `empty rows: ${empty.join(', ')}`);
        const kinds = new Set(home.rows.map((r) => r.kind));
        for (const kind of ['continue_watching', 'top10'] as const) expect(kinds.has(kind), `no ${kind} row (rows: ${[...kinds].join(', ')})`);
        expect(home.billboard, 'no billboard');
        return `${home.rows.length} rows: ${home.rows.map((r) => `${r.title} (${r.items.length})`).join(', ')}`;
      });

      await check('title detail + artwork', async () => {
        const page = await api.catalog.browse({ type: 'movies', sort: 'title', limit: 50 });
        const movie = page.items[0];
        expect(movie, 'no movies in the catalog');
        found.movie = movie;
        const detail = await api.catalog.title(movie.id);
        expect(detail.overview && detail.genres.length && detail.cast.length, `${detail.title}: overview, genres or cast missing`);
        const missing = (Object.entries(detail.images) as Array<[string, string | null]>).filter(([, key]) => !key).map(([kind]) => kind);
        expect(missing.length === 0, `${detail.title} has no ${missing.join(', ')}`);
        for (const [kind, key] of Object.entries(detail.images)) {
          const { res, body } = await get(imageUrl(origin, key, 342)!);
          expect(res.status === 200 && res.headers.get('content-type')?.startsWith('image/') && body.length > 0, `${kind} image → HTTP ${res.status}`);
        }
        const person = detail.cast.find((c) => c.profileImage);
        if (person) {
          const { res } = await get(imageUrl(origin, person.profileImage, 185)!);
          expect(res.status === 200, `headshot of ${person.name} → HTTP ${res.status}`);
        }
        return `${detail.title} (${detail.year}), ${detail.cast.length} cast, poster/backdrop/thumb/logo served`;
      });

      const target = found.movie;
      if (target) {
        await check('playback (browser)', async () => {
          const info = await api.playback.start({ titleId: target.id, startPositionMs: 0, capabilities: BROWSER });
          try {
            return `${target.title}: ${await fetchStream(info)}`;
          } finally {
            await api.playback.stop(info.sessionId, { positionMs: 0 }).catch(() => undefined);
          }
        });
        await check('playback (HLS, 480p cap)', async () => {
          // A client without direct play gets HLS for any file; the 480p cap makes the server transcode anything
          // larger (remux otherwise), so this exercises ffmpeg end to end.
          const info = await api.playback.start({
            titleId: target.id,
            startPositionMs: 0,
            maxQuality: '480p',
            capabilities: { ...BROWSER, supportsDirectPlay: false },
          });
          try {
            expect(info.streamType === 'hls', `expected HLS, got ${info.streamType} (${info.method})`);
            return `${target.title}: ${await fetchStream(info)}`;
          } finally {
            await api.playback.stop(info.sessionId, { positionMs: 0 }).catch(() => undefined);
          }
        });
      }
    }

    await check('kids profile', async () => {
      const family = account((a) => a.profiles.some((p) => p.isKids), 'account with a Kids profile');
      const kidsSpec = family.profiles.find((p) => p.isKids)!;
      const { api, profile } = await signIn(family, kidsSpec.name);
      expect(profile.isKids, `${kidsSpec.name} is not a kids profile`);
      const cards: TitleCard[] = [];
      let cursor: string | undefined;
      do {
        const page = await api.catalog.browse({ sort: 'title', limit: 50, cursor });
        cards.push(...page.items);
        cursor = page.nextCursor ?? undefined;
      } while (cursor);
      expect(cards.length > 0, 'the Kids profile sees no titles');
      const home = await api.catalog.home();
      const seen = [...cards, ...home.rows.flatMap((r) => r.items), ...(home.billboard ? [home.billboard] : [])];
      const tooMature = seen.filter((c) => c.maturityLevel > profile.maturityLevel).map((c) => `${c.title} (${c.contentRating})`);
      expect(tooMature.length === 0, `above the profile's maturity level ${profile.maturityLevel}: ${[...new Set(tooMature)].join(', ')}`);
      return `${cards.length} titles, all rated for ages ≤ ${profile.maturityLevel}: ${cards.map((c) => c.title).join(', ')}`;
    });

    await check('PIN-locked profile', async () => {
      const a = account((x) => x.profiles.some((p) => p.pin), 'PIN-locked profile');
      const spec = a.profiles.find((p) => p.pin)!;
      const api = client();
      await api.auth.login({ email: a.email, password });
      const profile = (await api.profiles.list()).find((p) => p.name === spec.name);
      expect(profile?.hasPin, `${spec.name} has no PIN`);
      const refused = await api.auth.selectProfile({ profileId: profile.id }).then(
        () => null,
        (err: unknown) => (isApiError(err) ? err.code : String(err)),
      );
      expect(refused === 'profile_pin_required', `selecting ${spec.name} without a PIN → ${refused ?? 'accepted'}`);
      await api.auth.selectProfile({ profileId: profile.id, pin: spec.pin });
      return `${spec.name}: refused without PIN, opens with ${spec.pin}`;
    });

    await check('lapsed account', async () => {
      const a = account((x) => x.role === 'user' && x.plan === null, 'account without a subscription');
      const { api } = await signIn(a, a.profiles[0]!.name);
      const code = await api.catalog.home().then(
        () => null,
        (err: unknown) => (isApiError(err) ? err.code : String(err)),
      );
      expect(code === 'subscription_required', `home for ${a.email} → ${code ?? 'served'}`);
      return `${a.email}: subscription_required`;
    });
  } finally {
    for (const api of opened) await api.auth.logout().catch(() => undefined);
  }
  return results;

  /** Fetch the start of a stream: a byte range of a file, or master → media playlist → first segment of HLS. */
  async function fetchStream(info: PlaybackInfo): Promise<string> {
    if (info.streamType === 'file') {
      const { res, body } = await get(info.streamUrl, { range: 'bytes=0-65535' });
      expect(res.status === 206 && body.length > 0, `file stream → HTTP ${res.status}`);
      return `${info.method}, ${info.mimeType}, ${info.quality}, ${body.length} bytes of ${res.headers.get('content-range')?.split('/')[1] ?? '?'}`;
    }
    const master = await playlist(info.streamUrl);
    const media = await playlist(master.uris[0]!);
    const segment = await get(media.uris[0]!);
    expect(segment.res.status === 200 && segment.body.length > 0, `first segment → HTTP ${segment.res.status}`);
    return `${info.method}, ${info.quality}, ${media.uris.length} segments, first ${segment.body.length} bytes`;
  }

  async function playlist(url: string): Promise<{ uris: string[] }> {
    const absolute = new URL(url, origin).toString();
    const { res, body } = await get(absolute);
    const text = body.toString('utf8');
    expect(res.status === 200 && text.startsWith('#EXTM3U'), `${new URL(absolute).pathname} → HTTP ${res.status}`);
    const uris = text
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'))
      .map((uri) => new URL(uri, absolute).toString());
    expect(uris.length > 0, `${new URL(absolute).pathname} lists nothing`);
    return { uris };
  }
}
