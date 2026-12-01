import { readFile, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { Writable } from 'node:stream';
import { and, eq, sql } from 'drizzle-orm';
import { SignJWT } from 'jose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PlaybackInfo, SeasonEpisodes, StreamLimitDetails } from '@viaucloudy/contracts';
import { createSrt } from '../../../test/media';
import { createTestContext, testConfig, type TestContext, type TestUser } from '../../../test/helpers';
import { buildApp } from '../../app';
import { createDb } from '../../db/client';
import { devices, mediaFiles, planLibraries, plans, playbackSessions, profiles, sessions, subscriptions, titles, watchHistory, watchProgress } from '../../db/schema';
import { randomToken, sha256 } from '../../lib/crypto';
import type { PlaybackModuleService } from './service';
import { BROWSER_CAPS, HLS_ONLY_CAPS, sampleVideo, seedExternalSubtitle, seedLibrary, seedMovie, seedShow } from './test-support';

describe('playback API', () => {
  let t: TestContext;
  let mp4: string;
  let mkv: string;
  let service: PlaybackModuleService;

  beforeAll(async () => {
    t = await createTestContext();
    service = t.app.services.playback as PlaybackModuleService;
    mp4 = await sampleVideo(t, 'movie.mp4');
    mkv = await sampleVideo(t, 'multi.mkv', { audioLanguages: ['eng', 'spa'], subtitleLanguages: ['eng'] });
  });
  afterAll(() => t.close());
  beforeEach(() => t.reset());

  const start = (token: string, body: Record<string, unknown>) =>
    t.app.inject({ method: 'POST', url: '/api/v1/playback/start', headers: t.bearer(token), payload: { capabilities: BROWSER_CAPS, ...body } });
  const heartbeat = (token: string, sessionId: string, positionMs: number, state = 'playing') =>
    t.app.inject({ method: 'POST', url: `/api/v1/playback/${sessionId}/progress`, headers: t.bearer(token), payload: { positionMs, state } });
  const stop = (token: string, sessionId: string, positionMs: number) =>
    t.app.inject({ method: 'POST', url: `/api/v1/playback/${sessionId}/stop`, headers: t.bearer(token), payload: { positionMs } });
  /** Pretend `ms` of wall time passed since the last heartbeat (watched time only counts plausible progress). */
  const elapse = (sessionId: string, ms: number) =>
    t.db.update(playbackSessions).set({ lastHeartbeatAt: new Date(Date.now() - ms) }).where(eq(playbackSessions.id, sessionId));
  const sessionRow = async (id: string) => (await t.db.select().from(playbackSessions).where(eq(playbackSessions.id, id)))[0]!;

  /** Signs in the same account on another device. */
  async function otherDevice(u: TestUser, name = 'Living room TV') {
    const [device] = await t.db.insert(devices).values({ userId: u.user.id, name, platform: 'android_tv' }).returning();
    const [session] = await t.db
      .insert(sessions)
      .values({ userId: u.user.id, deviceId: device!.id, profileId: u.profileId, refreshTokenHash: sha256(randomToken()), expiresAt: new Date(Date.now() + 86_400_000) })
      .returning();
    return t.app.services.tokens.signAccess({ sub: u.user.id, role: u.user.role, sid: session!.id, did: device!.id, pid: u.profileId });
  }

  async function movie(opts: { title?: Partial<typeof titles.$inferInsert>; file?: string } = {}) {
    const lib = await seedLibrary(t, 'movies');
    const { title, files } = await seedMovie(t, { libraryId: lib.id, files: [{ path: opts.file ?? mp4 }], title: opts.title });
    return { lib, title, file: files[0]! };
  }

  describe('start', () => {
    it('refuses files the library stored with a manifest container (dash / hls), before any tool opens them (media-2)', async () => {
      const u = await t.createUser();
      const lib = await seedLibrary(t, 'movies');
      for (const container of ['dash', 'hls']) {
        const { title } = await seedMovie(t, { libraryId: lib.id, files: [{ path: mp4, media: { container } }] });
        const res = await start(u.token, { titleId: title.id });
        expect(res.statusCode, container).toBe(415);
        expect(res.json().error.code).toBe('unsupported_media');
      }
    });

    it('direct plays a browser-compatible movie and streams it with HTTP Range', async () => {
      const u = await t.createUser();
      const { title, file } = await movie();
      const res = await start(u.token, { titleId: title.id });
      expect(res.statusCode).toBe(200);
      const info = res.json<PlaybackInfo>();
      expect(info).toMatchObject({
        method: 'direct_play',
        streamType: 'file',
        mimeType: 'video/mp4',
        mediaFileId: file.id,
        startPositionMs: 0,
        quality: '480p',
        title: { id: title.id, title: title.title, type: 'movie', logo: 'logo-key', backdrop: 'backdrop-key' },
        episode: null,
        nextEpisode: null,
        selectedAudioIndex: 1,
        selectedSubtitleId: null,
        markers: { introStartMs: null, introEndMs: null, creditsStartMs: null },
        heartbeatIntervalMs: 10_000,
      });
      expect(info.durationMs).toBeGreaterThan(11_900);
      expect(info.streamUrl).toBe(`/api/v1/stream/${info.sessionId}/file?token=${info.streamToken}`);
      expect(info.audioTracks).toEqual([{ index: 1, language: 'en', label: 'English (Stereo, AAC)', codec: 'aac', channels: 2, isDefault: true }]);

      const row = await sessionRow(info.sessionId);
      expect(row).toMatchObject({ userId: u.user.id, profileId: u.profileId, deviceId: u.deviceId, method: 'direct_play', state: 'starting', quality: '480p' });

      const size = (await stat(mp4)).size;
      const bytes = await readFile(mp4);
      const full = await t.app.inject({ method: 'GET', url: info.streamUrl });
      expect(full.statusCode).toBe(200);
      expect(full.headers['content-type']).toBe('video/mp4');
      expect(full.headers['accept-ranges']).toBe('bytes');
      expect(Number(full.headers['content-length'])).toBe(size);
      expect(full.rawPayload.equals(bytes)).toBe(true);

      const part = await t.app.inject({ method: 'GET', url: info.streamUrl, headers: { range: 'bytes=100-199' } });
      expect(part.statusCode).toBe(206);
      expect(part.headers['content-range']).toBe(`bytes 100-199/${size}`);
      expect(part.headers['content-length']).toBe('100');
      expect(part.rawPayload.equals(bytes.subarray(100, 200))).toBe(true);

      const open = await t.app.inject({ method: 'GET', url: info.streamUrl, headers: { range: `bytes=${size - 10}-` } });
      expect(open.statusCode).toBe(206);
      expect(open.rawPayload.equals(bytes.subarray(size - 10))).toBe(true);

      const suffix = await t.app.inject({ method: 'GET', url: info.streamUrl, headers: { range: 'bytes=-50' } });
      expect(suffix.statusCode).toBe(206);
      expect(suffix.headers['content-range']).toBe(`bytes ${size - 50}-${size - 1}/${size}`);

      const beyond = await t.app.inject({ method: 'GET', url: info.streamUrl, headers: { range: `bytes=${size}-` } });
      expect(beyond.statusCode).toBe(416);
      expect(beyond.headers['content-range']).toBe(`bytes */${size}`);
      expect(beyond.json().error.code).toBe('range_not_satisfiable');

      const invalid = await t.app.inject({ method: 'GET', url: info.streamUrl, headers: { range: 'bytes=500-100' } });
      expect(invalid.statusCode).toBe(200);
      const stale = await t.app.inject({ method: 'GET', url: info.streamUrl, headers: { range: 'bytes=0-9', 'if-range': '"other"' } });
      expect(stale.statusCode).toBe(200);
      const fresh = await t.app.inject({ method: 'GET', url: info.streamUrl, headers: { range: 'bytes=0-9', 'if-range': full.headers.etag as string } });
      expect(fresh.statusCode).toBe(206);

      const head = await t.app.inject({ method: 'HEAD', url: info.streamUrl });
      expect(head.statusCode).toBe(200);
      expect(Number(head.headers['content-length'])).toBe(size);
      expect(head.rawPayload.length).toBe(0);
    });

    it('requires authentication, a profile and an entitlement; validates the body', async () => {
      const u = await t.createUser();
      const noPlan = await t.createUser({ plan: null });
      const { title } = await movie();
      expect((await t.app.inject({ method: 'POST', url: '/api/v1/playback/start', payload: { titleId: title.id, capabilities: BROWSER_CAPS } })).statusCode).toBe(401);
      expect((await start(u.accountToken, { titleId: title.id })).json().error.code).toBe('profile_required');
      const sub = await start(noPlan.token, { titleId: title.id });
      expect(sub.statusCode).toBe(403);
      expect(sub.json().error.code).toBe('subscription_required');
      const bad = await t.app.inject({ method: 'POST', url: '/api/v1/playback/start', headers: t.bearer(u.token), payload: { titleId: title.id } });
      expect(bad.statusCode).toBe(400);
      expect(bad.json().error.code).toBe('validation_failed');
      expect((await start(u.token, { titleId: title.id, capabilities: { ...BROWSER_CAPS, platform: 'fridge' } })).statusCode).toBe(400);
      expect((await start(u.token, { titleId: '00000000-0000-4000-8000-000000000000' })).statusCode).toBe(404);
      expect((await start(u.token, { titleId: title.id, episodeId: '00000000-0000-4000-8000-000000000000' })).statusCode).toBe(400);
      expect((await start(u.token, { titleId: title.id, audioStreamIndex: 9 })).statusCode).toBe(400);
      expect((await start(u.token, { titleId: title.id, subtitle: { kind: 'external', id: 'nope' } })).statusCode).toBe(400);
      expect((await start(u.token, { titleId: title.id, mediaFileId: '00000000-0000-4000-8000-000000000000' })).statusCode).toBe(404);
      // Staff are always entitled
      const owner = await t.createUser({ role: 'owner', plan: null });
      expect((await start(owner.token, { titleId: title.id })).statusCode).toBe(200);
    });

    it('enforces maturity and plan libraries (403 maturity_restricted / content_not_in_plan) and visibility (404)', async () => {
      const { lib, title } = await movie({ title: { maturityLevel: 16 } });
      const kid = await t.createUser({ profile: { isKids: true, maturityLevel: 7 } });
      const res = await start(kid.token, { titleId: title.id });
      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe('maturity_restricted');

      const other = await seedLibrary(t, 'movies', { name: 'Kids' });
      const plan = await t.createPlan({ restrictLibraries: true, maxQuality: '1080p' });
      await t.db.insert(planLibraries).values({ planId: plan.id, libraryId: other.id });
      const restricted = await t.createUser({ plan: plan.slug });
      const r2 = await start(restricted.token, { titleId: title.id });
      expect(r2.statusCode).toBe(403);
      expect(r2.json().error.code).toBe('content_not_in_plan');
      await t.db.insert(planLibraries).values({ planId: plan.id, libraryId: lib.id });
      t.app.services.entitlements.invalidate();
      expect((await start(restricted.token, { titleId: title.id })).statusCode).toBe(200);

      const adult = await t.createUser();
      await t.db.update(titles).set({ isHidden: true }).where(eq(titles.id, title.id));
      expect((await start(adult.token, { titleId: title.id })).statusCode).toBe(404);
      await t.db.update(titles).set({ isHidden: false }).where(eq(titles.id, title.id));
      await t.db.update(mediaFiles).set({ isMissing: true }).where(eq(mediaFiles.titleId, title.id));
      expect((await start(adult.token, { titleId: title.id })).statusCode).toBe(404);
    });

    it('picks the best present file within the plan quality and honours an explicit version', async () => {
      const lib = await seedLibrary(t, 'movies');
      const big = await sampleVideo(t, 'big.mp4', { width: 1280, height: 720, durationSec: 4 });
      const { title, files } = await seedMovie(t, {
        libraryId: lib.id,
        files: [{ path: mp4 }, { path: big }, { path: path.join(path.dirname(mp4), 'gone.mp4'), probeFrom: mp4, media: { isMissing: true } }],
      });
      const [small, hd] = files;
      const sd = await t.createUser({ plan: { slug: 'sd', maxQuality: '480p', maxStreams: 4 } });
      const hdUser = await t.createUser({ plan: { slug: 'hd', maxQuality: '1080p', maxStreams: 4 } });
      expect((await start(sd.token, { titleId: title.id })).json<PlaybackInfo>().mediaFileId).toBe(small!.id);
      expect((await start(hdUser.token, { titleId: title.id })).json<PlaybackInfo>().mediaFileId).toBe(hd!.id);
      // An explicit HD file on an SD plan is transcoded down, never served raw.
      const forced = (await start(sd.token, { titleId: title.id, mediaFileId: hd!.id })).json<PlaybackInfo>();
      expect(forced).toMatchObject({ mediaFileId: hd!.id, method: 'transcode', streamType: 'hls', quality: '480p' });
      expect((await t.app.inject({ method: 'GET', url: `/api/v1/stream/${forced.sessionId}/file?token=${forced.streamToken}` })).statusCode).toBe(404);
      // A requested lower quality also applies
      const low = (await start(hdUser.token, { titleId: title.id, mediaFileId: hd!.id, maxQuality: '480p' })).json<PlaybackInfo>();
      expect(low.method).toBe('transcode');
      // Unreadable files are skipped
      await rm(path.join(path.dirname(mp4), 'nothing-here.mp4'), { force: true });
      await t.db.update(mediaFiles).set({ path: path.join(path.dirname(mp4), 'nothing-here.mp4') }).where(eq(mediaFiles.id, hd!.id));
      expect((await start(hdUser.token, { titleId: title.id })).json<PlaybackInfo>().mediaFileId).toBe(small!.id);
    });

    it('resumes from watch progress unless completed; explicit start position wins', async () => {
      const u = await t.createUser({ plan: { slug: 'many', maxStreams: 10 } });
      const { title } = await movie();
      await t.db.insert(watchProgress).values({ profileId: u.profileId, titleId: title.id, positionMs: 5_000, durationMs: 12_000 });
      expect((await start(u.token, { titleId: title.id })).json<PlaybackInfo>().startPositionMs).toBe(5_000);
      expect((await start(u.token, { titleId: title.id, startPositionMs: 1_234 })).json<PlaybackInfo>().startPositionMs).toBe(1_234);
      await t.db.update(watchProgress).set({ completed: true }).where(eq(watchProgress.profileId, u.profileId));
      expect((await start(u.token, { titleId: title.id })).json<PlaybackInfo>().startPositionMs).toBe(0);
      expect((await start(u.token, { titleId: title.id, startPositionMs: 999_999 })).json<PlaybackInfo>().startPositionMs).toBe(0);
    });

    it('selects audio/subtitles from the profile preferences and lists sidecar + embedded subtitles', async () => {
      const u = await t.createUser({ profile: { audioLanguage: 'es', subtitleLanguage: 'en', language: 'en' } });
      const { file, title } = await movie({ file: mkv });
      const srt = await createSrt(path.join(path.dirname(mkv), 'multi.en.forced.srt'), [[1, 2, 'Forced line']]);
      const ext = await seedExternalSubtitle(t, file.id, srt, { language: 'en', isForced: true });
      const info = (await start(u.token, { titleId: title.id })).json<PlaybackInfo>();
      // eng + spa audio: profile prefers Spanish → not the default track → browsers get a remux.
      expect(info.audioTracks.map((a) => [a.index, a.language])).toEqual([[1, 'en'], [2, 'es']]);
      expect(info.selectedAudioIndex).toBe(2);
      expect(info.method).toBe('direct_stream');
      expect(info.subtitleTracks).toEqual([
        expect.objectContaining({ id: 'e3', kind: 'embedded', language: 'en', label: 'English', isForced: false, requiresBurnIn: false }),
        expect.objectContaining({ id: ext.id, kind: 'external', language: 'en', label: 'English (Forced)', isForced: true }),
      ]);
      expect(info.selectedSubtitleId).toBe('e3'); // regular subtitles preferred over forced ones
      for (const track of info.subtitleTracks) expect(track.url).toMatch(new RegExp(`^/api/v1/stream/${info.sessionId}/subtitles/${track.id}\\.vtt\\?token=`));

      const embedded = await t.app.inject({ method: 'GET', url: info.subtitleTracks[0]!.url! });
      expect(embedded.statusCode).toBe(200);
      expect(embedded.headers['content-type']).toBe('text/vtt; charset=utf-8');
      expect(embedded.body).toMatch(/^WEBVTT/);
      expect(embedded.body).toContain('[eng] Line 1');
      const sidecar = await t.app.inject({ method: 'GET', url: info.subtitleTracks[1]!.url! });
      expect(sidecar.body).toBe('WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nForced line\n');
      const unknown = info.subtitleTracks[0]!.url!.replace('/e3.vtt', '/e9.vtt');
      expect((await t.app.inject({ method: 'GET', url: unknown })).statusCode).toBe(404);
      // Cached under TRANSCODE_DIR/subs/<mediaFileId>/
      expect((await stat(path.join(t.config.transcodeDir, 'subs', file.id))).isDirectory()).toBe(true);

      // Explicit choices: subtitles off, default audio → direct play is not possible for mkv in a browser anyway
      const off = (await start(u.token, { titleId: title.id, subtitle: null, audioStreamIndex: 1 })).json<PlaybackInfo>();
      expect(off.selectedSubtitleId).toBeNull();
      expect(off.selectedAudioIndex).toBe(1);
      const forced = (await start(u.token, { titleId: title.id, subtitle: { kind: 'external', id: ext.id } })).json<PlaybackInfo>();
      expect(forced.selectedSubtitleId).toBe(ext.id);
    });
  });

  describe('stream slots', () => {
    it('409 stream_limit_reached with the active sessions; same device replaces its stream; stale sessions do not count', async () => {
      const u = await t.createUser({ plan: { slug: 'basic', maxStreams: 1 } });
      const tvToken = await otherDevice(u);
      const { title } = await movie();
      const first = (await start(u.token, { titleId: title.id })).json<PlaybackInfo>();

      const blocked = await start(tvToken, { titleId: title.id });
      expect(blocked.statusCode).toBe(409);
      const err = blocked.json<{ error: { code: string; details: StreamLimitDetails } }>().error;
      expect(err.code).toBe('stream_limit_reached');
      expect(err.details).toEqual({ maxStreams: 1, activeSessions: [{ deviceName: 'Test device', profileName: expect.stringMatching(/^Profile/), titleName: title.title }] });

      // Same device: the new stream replaces the old one.
      const second = (await start(u.token, { titleId: title.id })).json<PlaybackInfo>();
      expect(second.sessionId).not.toBe(first.sessionId);
      expect(await sessionRow(first.sessionId)).toMatchObject({ state: 'ended', endReason: 'replaced' });
      const gone = await t.app.inject({ method: 'GET', url: first.streamUrl });
      expect(gone.statusCode).toBe(410);
      expect(gone.json().error.code).toBe('stream_ended');
      expect((await heartbeat(u.token, first.sessionId, 1000)).json()).toEqual({ ok: true, stop: { reason: 'replaced' } });
      // The replaced player can no longer move the resume point; the new session owns it.
      await elapse(second.sessionId, 10_000);
      await heartbeat(u.token, second.sessionId, 7_000);
      await heartbeat(u.token, first.sessionId, 2_000);
      expect((await stop(u.token, first.sessionId, 2_500)).statusCode).toBe(200);
      expect((await t.db.select().from(watchProgress).where(eq(watchProgress.titleId, title.id)))[0]!.positionMs).toBe(7_000);

      // A stale heartbeat frees the slot.
      await elapse(second.sessionId, 10 * 60_000);
      expect((await start(tvToken, { titleId: title.id })).statusCode).toBe(200);
      // ... and the stale session cannot come back while the slot is taken.
      expect((await heartbeat(u.token, second.sessionId, 2000)).json()).toEqual({ ok: true, stop: { reason: 'stream_limit_reached' } });
    });

    it('a stale session is revived by a heartbeat while a slot is free', async () => {
      const u = await t.createUser({ plan: { slug: 'basic1', maxStreams: 1 } });
      const { title } = await movie();
      const info = (await start(u.token, { titleId: title.id })).json<PlaybackInfo>();
      await elapse(info.sessionId, 10 * 60_000);
      expect((await heartbeat(u.token, info.sessionId, 3000)).json()).toEqual({ ok: true });
      expect((await sessionRow(info.sessionId)).endedAt).toBeNull();
    });

    it('503 transcode_limit_reached when every transcoder slot is busy', async () => {
      await t.app.services.settings.set('transcoding.maxConcurrent', 1);
      const a = await t.createUser();
      const b = await t.createUser();
      const { title } = await movie();
      const caps = { ...HLS_ONLY_CAPS, videoCodecs: ['vp9'] };
      expect((await start(a.token, { titleId: title.id, capabilities: caps })).json<PlaybackInfo>().method).toBe('transcode');
      const busy = await start(b.token, { titleId: title.id, capabilities: caps });
      expect(busy.statusCode).toBe(503);
      expect(busy.json().error.code).toBe('transcode_limit_reached');
      // Direct play needs no transcoder.
      expect((await start(b.token, { titleId: title.id })).statusCode).toBe(200);
      await t.app.services.settings.reset(['transcoding.maxConcurrent']);
    });
  });

  describe('progress, stop and history', () => {
    it('heartbeats persist the resume point and mark completion; history needs ≥ 50% watched', async () => {
      const u = await t.createUser();
      const { title } = await movie();
      const info = (await start(u.token, { titleId: title.id })).json<PlaybackInfo>();
      await elapse(info.sessionId, 10_000);
      expect((await heartbeat(u.token, info.sessionId, 4_000)).json()).toEqual({ ok: true });
      let [wp] = await t.db.select().from(watchProgress).where(eq(watchProgress.profileId, u.profileId));
      expect(wp).toMatchObject({ titleId: title.id, episodeId: null, positionMs: 4_000, completed: false });
      expect(wp!.durationMs).toBeGreaterThan(11_900);
      expect(await sessionRow(info.sessionId)).toMatchObject({ state: 'playing', positionMs: 4_000, watchedMs: 4_000 });

      // A seek forward does not count as watched time.
      expect((await heartbeat(u.token, info.sessionId, 9_000, 'paused')).json()).toEqual({ ok: true });
      expect(await sessionRow(info.sessionId)).toMatchObject({ state: 'paused', watchedMs: 4_000 });
      await elapse(info.sessionId, 10_000);
      await heartbeat(u.token, info.sessionId, 11_000);
      [wp] = await t.db.select().from(watchProgress).where(eq(watchProgress.profileId, u.profileId));
      expect(wp!.completed).toBe(true); // ≥ 90%

      const stopped = await stop(u.token, info.sessionId, 11_500);
      expect(stopped.json()).toEqual({ ok: true, nextEpisode: null });
      expect(await sessionRow(info.sessionId)).toMatchObject({ state: 'ended', endReason: 'stopped' });
      const history = await t.db.select().from(watchHistory).where(eq(watchHistory.profileId, u.profileId));
      expect(history).toHaveLength(1); // 4s + 2s + 0.5s ≥ 50% of 12s
      expect(history[0]).toMatchObject({ titleId: title.id, episodeId: null });
      expect(history[0]!.watchedMs).toBe(6_500);
      // Stop is idempotent
      expect((await stop(u.token, info.sessionId, 11_500)).statusCode).toBe(200);
      expect(await t.db.select().from(watchHistory)).toHaveLength(1);
      // Ended → stop instruction on the next heartbeat; media URLs are gone.
      expect((await heartbeat(u.token, info.sessionId, 11_600)).json()).toEqual({ ok: true, stop: { reason: 'stopped' } });
      expect((await t.app.inject({ method: 'GET', url: info.streamUrl })).statusCode).toBe(410);
    });

    it('short viewings leave no history; heartbeats validate input and ownership (no IDOR)', async () => {
      const u = await t.createUser();
      const mallory = await t.createUser();
      const { title } = await movie();
      const info = (await start(u.token, { titleId: title.id })).json<PlaybackInfo>();
      expect((await heartbeat(mallory.token, info.sessionId, 1000)).statusCode).toBe(404);
      expect((await stop(mallory.token, info.sessionId, 1000)).statusCode).toBe(404);
      expect((await heartbeat(u.token, info.sessionId, 1000, 'dancing')).statusCode).toBe(400);
      expect((await heartbeat(u.token, info.sessionId, -5)).statusCode).toBe(400);
      expect((await t.app.inject({ method: 'POST', url: `/api/v1/playback/${info.sessionId}/progress`, payload: { positionMs: 1, state: 'playing' } })).statusCode).toBe(401);
      expect((await heartbeat(u.token, 'not-a-uuid', 1000)).statusCode).toBe(400);
      // A start-up heartbeat at ~0 is not a resume point
      await heartbeat(u.token, info.sessionId, 300, 'buffering');
      expect(await t.db.select().from(watchProgress)).toHaveLength(0);
      await elapse(info.sessionId, 5_000);
      await heartbeat(u.token, info.sessionId, 2_000);
      await stop(u.token, info.sessionId, 2_500);
      expect(await t.db.select().from(watchHistory)).toHaveLength(0);
      expect((await t.db.select().from(watchProgress))[0]).toMatchObject({ positionMs: 2_500, completed: false });
    });

    it('a lapsed subscription stops the stream on the next heartbeat', async () => {
      const u = await t.createUser();
      const { title } = await movie();
      const info = (await start(u.token, { titleId: title.id })).json<PlaybackInfo>();
      await t.db.update(subscriptions).set({ status: 'canceled' }).where(eq(subscriptions.userId, u.user.id));
      t.app.services.entitlements.invalidate(u.user.id);
      expect((await heartbeat(u.token, info.sessionId, 3_000)).json()).toEqual({ ok: true, stop: { reason: 'subscription_ended' } });
      expect(await sessionRow(info.sessionId)).toMatchObject({ state: 'ended', endReason: 'subscription_ended' });
      expect((await t.db.select().from(watchProgress))[0]!.positionMs).toBe(3_000);
    });
  });

  describe('shows', () => {
    async function show() {
      const lib = await seedLibrary(t, 'shows');
      return seedShow(t, {
        libraryId: lib.id,
        episodes: [
          { season: 1, episode: 1, file: mp4, markers: { introStartMs: 1_000, introEndMs: 3_000, creditsStartMs: 10_000 } },
          { season: 1, episode: 2, file: mp4 },
          { season: 1, episode: 3, file: mp4 },
          { season: 1, episode: 4, file: null },
          { season: 0, episode: 1, file: mp4 },
        ],
      });
    }

    it('plays the next-up episode, returns markers and next episode, completes at the credits', async () => {
      const u = await t.createUser({ plan: { slug: 'fam', maxStreams: 5 } });
      const { title, episodes: eps } = await show();
      const [e1, e2, e3, , special] = eps;
      const info = (await start(u.token, { titleId: title.id })).json<PlaybackInfo>();
      expect(info.episode).toMatchObject({ id: e1!.id, seasonNumber: 1, episodeNumber: 1, label: 'S1:E1', available: true, progress: null, still: 'still-1-1' });
      expect(info.markers).toEqual({ introStartMs: 1_000, introEndMs: 3_000, creditsStartMs: 10_000 });
      expect(info.nextEpisode).toEqual({
        titleId: title.id,
        episodeId: e2!.id,
        seasonNumber: 1,
        episodeNumber: 2,
        name: 'Episode 2',
        still: 'still-1-2',
        runtimeMinutes: 1,
        label: 'S1:E2',
      });
      // The user hid the show from Continue Watching earlier; watching again brings it back.
      await t.db.insert(watchProgress).values({ profileId: u.profileId, titleId: title.id, episodeId: e3!.id, positionMs: 1, durationMs: 12_000, hiddenFromContinue: true });
      await t.db.update(watchProgress).set({ updatedAt: new Date(Date.now() - 86_400_000) }).where(eq(watchProgress.episodeId, e3!.id));
      // Credits at 10s < 90% of 12s → completed.
      await heartbeat(u.token, info.sessionId, 10_100);
      const rows = await t.db.select().from(watchProgress).where(eq(watchProgress.profileId, u.profileId));
      expect(rows.find((r) => r.episodeId === e1!.id)).toMatchObject({ completed: true, hiddenFromContinue: false });
      expect(rows.find((r) => r.episodeId === e3!.id)).toMatchObject({ hiddenFromContinue: false });
      const stopped = await stop(u.token, info.sessionId, 10_200);
      expect(stopped.json().nextEpisode).toMatchObject({ episodeId: e2!.id, label: 'S1:E2' });

      // Next up is now E2.
      const again = (await start(u.token, { titleId: title.id })).json<PlaybackInfo>();
      expect(again.episode?.id).toBe(e2!.id);
      const next = await t.app.inject({ method: 'GET', url: `/api/v1/playback/next/${title.id}`, headers: t.bearer(u.token) });
      expect(next.json()).toMatchObject({ episodeId: e2!.id });
      // Explicit episode: E3 is the last playable regular episode (E4 has no file) → null; specials chain separately.
      const after3 = await t.app.inject({ method: 'GET', url: `/api/v1/playback/next/${title.id}?episodeId=${e3!.id}`, headers: t.bearer(u.token) });
      expect(after3.statusCode).toBe(200);
      expect(after3.json()).toBeNull();
      const after2 = await t.app.inject({ method: 'GET', url: `/api/v1/playback/next/${title.id}?episodeId=${e2!.id}`, headers: t.bearer(u.token) });
      expect(after2.json()).toMatchObject({ episodeId: e3!.id, label: 'S1:E3' });
      const afterSpecial = await t.app.inject({ method: 'GET', url: `/api/v1/playback/next/${title.id}?episodeId=${special!.id}`, headers: t.bearer(u.token) });
      expect(afterSpecial.json()).toBeNull();
      const explicit = (await start(u.token, { titleId: title.id, episodeId: special!.id })).json<PlaybackInfo>();
      expect(explicit.episode).toMatchObject({ seasonNumber: 0, episodeNumber: 1 });
      expect(explicit.nextEpisode).toBeNull();

      // Watching E1 again: the new viewing is not finished, but E1 stays "watched" on the episode list.
      const rewatch = (await start(u.token, { titleId: title.id, episodeId: e1!.id, startPositionMs: 0 })).json<PlaybackInfo>();
      await heartbeat(u.token, rewatch.sessionId, 2_500);
      const [row1] = await t.db.select().from(watchProgress).where(and(eq(watchProgress.profileId, u.profileId), eq(watchProgress.episodeId, e1!.id)));
      expect(row1).toMatchObject({ completed: false, positionMs: 2_500 });
      expect(row1!.watchedAt).toBeInstanceOf(Date);
      const season = await t.app.inject({ method: 'GET', url: `/api/v1/titles/${title.id}/seasons/1`, headers: t.bearer(u.token) });
      const listed = season.json<SeasonEpisodes>().episodes;
      expect(listed.find((e) => e.id === e1!.id)).toMatchObject({ completed: false, watched: true });
      expect(listed.find((e) => e.id === e2!.id)).toMatchObject({ completed: false, watched: false });
    });

    it('next endpoint: auth, unknown episode, movies, visibility', async () => {
      const u = await t.createUser();
      const { title } = await show();
      const { title: film } = await movie();
      expect((await t.app.inject({ method: 'GET', url: `/api/v1/playback/next/${title.id}` })).statusCode).toBe(401);
      expect((await t.app.inject({ method: 'GET', url: `/api/v1/playback/next/${title.id}?episodeId=00000000-0000-4000-8000-000000000000`, headers: t.bearer(u.token) })).statusCode).toBe(404);
      const m = await t.app.inject({ method: 'GET', url: `/api/v1/playback/next/${film.id}`, headers: t.bearer(u.token) });
      expect(m.statusCode).toBe(200);
      expect(m.json()).toBeNull();
      const kid = await t.createUser({ profile: { isKids: true, maturityLevel: 7 } });
      expect((await t.app.inject({ method: 'GET', url: `/api/v1/playback/next/${title.id}`, headers: t.bearer(kid.token) })).json().error.code).toBe('maturity_restricted');
      // An episode of another show is not this show's episode
      const { episodes: others } = await show();
      expect((await start(u.token, { titleId: title.id, episodeId: others[0]!.id })).statusCode).toBe(404);
    });

    it('offline progress sync: newest wins, invisible titles skipped, completed items recorded once', async () => {
      const u = await t.createUser();
      const { title, episodes: eps } = await show();
      const { title: film } = await movie();
      const { title: adult } = await movie({ title: { maturityLevel: 18 } });
      const kid = await t.createUser({ profile: { isKids: true, maturityLevel: 7 } });
      const now = Date.now();
      await t.db.insert(watchProgress).values({ profileId: u.profileId, titleId: film.id, positionMs: 9_000, durationMs: 12_000, updatedAt: new Date(now) });
      const put = (token: string, items: unknown[]) => t.app.inject({ method: 'PUT', url: '/api/v1/playback/progress', headers: t.bearer(token), payload: { items } });
      const items = [
        { titleId: film.id, positionMs: 1_000, durationMs: 12_000, watchedAt: new Date(now - 60_000).toISOString() }, // older than server
        { titleId: title.id, episodeId: eps[0]!.id, positionMs: 3_000, durationMs: 12_000, watchedAt: new Date(now - 120_000).toISOString() },
        { titleId: title.id, episodeId: eps[0]!.id, positionMs: 11_500, durationMs: 12_000, watchedAt: new Date(now - 30_000).toISOString() }, // newer dup
        { titleId: title.id, episodeId: eps[1]!.id, positionMs: 2_000, durationMs: 12_000, watchedAt: new Date(now - 10_000).toISOString() },
        { titleId: title.id, positionMs: 2_000, durationMs: 12_000, watchedAt: new Date(now).toISOString() }, // show without episode → skipped
        { titleId: film.id, episodeId: eps[0]!.id, positionMs: 1, durationMs: 1, watchedAt: new Date(now).toISOString() }, // wrong title → skipped
      ];
      expect((await put(u.token, items)).json()).toEqual({ ok: true });
      const rows = await t.db.select().from(watchProgress).where(eq(watchProgress.profileId, u.profileId));
      expect(rows.find((r) => r.titleId === film.id)).toMatchObject({ positionMs: 9_000 });
      expect(rows.find((r) => r.episodeId === eps[0]!.id)).toMatchObject({ positionMs: 11_500, completed: true });
      expect(rows.find((r) => r.episodeId === eps[1]!.id)).toMatchObject({ positionMs: 2_000, completed: false });
      expect(rows).toHaveLength(3);
      await put(u.token, items); // replay → idempotent
      expect(await t.db.select().from(watchHistory).where(eq(watchHistory.profileId, u.profileId))).toHaveLength(1);
      // Starting it again offline keeps it "watched".
      const firstWatched = rows.find((r) => r.episodeId === eps[0]!.id)!.watchedAt;
      expect(firstWatched).toEqual(new Date(now - 30_000));
      await put(u.token, [{ titleId: title.id, episodeId: eps[0]!.id, positionMs: 1_000, durationMs: 12_000, watchedAt: new Date(now - 5_000).toISOString() }]);
      const [rewatched] = await t.db.select().from(watchProgress).where(eq(watchProgress.episodeId, eps[0]!.id));
      expect(rewatched).toMatchObject({ completed: false, positionMs: 1_000, watchedAt: firstWatched });
      // Newer offline data overrides older server data
      await put(u.token, [{ titleId: film.id, positionMs: 4_000, durationMs: 12_000, watchedAt: new Date(now + 1_000).toISOString() }]);
      expect((await t.db.select().from(watchProgress).where(and(eq(watchProgress.profileId, u.profileId), eq(watchProgress.titleId, film.id))))[0]!.positionMs).toBe(4_000);
      // Kids profile: the 18+ title is silently ignored
      await put(kid.token, [{ titleId: adult.id, positionMs: 1_000, durationMs: 12_000, watchedAt: new Date(now).toISOString() }]);
      expect(await t.db.select().from(watchProgress).where(eq(watchProgress.profileId, kid.profileId))).toHaveLength(0);
      expect((await put(u.token, [{ titleId: 'x', positionMs: 1, durationMs: 1, watchedAt: 'yesterday' }])).statusCode).toBe(400);
    });
  });

  describe('switch', () => {
    it('switches audio/quality on the same session with a new HLS generation', async () => {
      const u = await t.createUser({ plan: { slug: 'one', maxStreams: 1 } });
      const { title } = await movie({ file: mkv });
      const info = (await start(u.token, { titleId: title.id })).json<PlaybackInfo>();
      expect(info).toMatchObject({ method: 'direct_stream', streamType: 'hls', mimeType: 'application/vnd.apple.mpegurl' });
      expect(info.streamUrl).toBe(`/api/v1/stream/${info.sessionId}/master.m3u8?token=${info.streamToken}&v=0`);
      const sw = await t.app.inject({
        method: 'POST',
        url: `/api/v1/playback/${info.sessionId}/switch`,
        headers: t.bearer(u.token),
        payload: { audioStreamIndex: 2, maxQuality: '480p', positionMs: 4_000 },
      });
      expect(sw.statusCode).toBe(200);
      const next = sw.json<PlaybackInfo>();
      expect(next).toMatchObject({ sessionId: info.sessionId, selectedAudioIndex: 2, startPositionMs: 4_000, method: 'direct_stream' });
      expect(next.streamUrl).toContain('&v=1');
      const master = await t.app.inject({ method: 'GET', url: next.streamUrl });
      expect(master.body).toContain('v1/index.m3u8?token=');
      const oldVariant = await t.app.inject({ method: 'GET', url: `/api/v1/stream/${info.sessionId}/v0/index.m3u8?token=${info.streamToken}` });
      expect(oldVariant.statusCode).toBe(404);
      // Still one stream slot in use
      expect(await t.db.select().from(playbackSessions).where(eq(playbackSessions.userId, u.user.id))).toHaveLength(1);
      const bad = await t.app.inject({ method: 'POST', url: `/api/v1/playback/${info.sessionId}/switch`, headers: t.bearer(u.token), payload: { subtitle: { kind: 'embedded', id: 'e99' }, positionMs: 0 } });
      expect(bad.statusCode).toBe(400);
      await stop(u.token, info.sessionId, 5_000);
      const ended = await t.app.inject({ method: 'POST', url: `/api/v1/playback/${info.sessionId}/switch`, headers: t.bearer(u.token), payload: { positionMs: 0 } });
      expect(ended.statusCode).toBe(410);
    });
  });

  describe('stream tokens', () => {
    it('rejects wrong-session, foreign, expired, malformed and non-stream tokens; ended sessions → 410', async () => {
      const u = await t.createUser({ plan: { slug: 'dual', maxStreams: 3 } });
      const tv = await otherDevice(u);
      const { title } = await movie();
      const a = (await start(u.token, { titleId: title.id })).json<PlaybackInfo>();
      const b = (await start(tv, { titleId: title.id })).json<PlaybackInfo>();
      const url = (sid: string, token: string) => `/api/v1/stream/${sid}/file?token=${token}`;
      expect((await t.app.inject({ method: 'GET', url: url(a.sessionId, b.streamToken) })).statusCode).toBe(403);
      expect((await t.app.inject({ method: 'GET', url: `/api/v1/stream/${a.sessionId}/file` })).statusCode).toBe(400);
      expect((await t.app.inject({ method: 'GET', url: url(a.sessionId, 'garbage') })).statusCode).toBe(401);
      expect((await t.app.inject({ method: 'GET', url: url(a.sessionId, u.token) })).statusCode).toBe(401); // access token
      const key = new TextEncoder().encode(t.config.jwtSecret);
      const expired = await new SignJWT({ psid: a.sessionId, typ: 'stream' })
        .setProtectedHeader({ alg: 'HS256' })
        .setSubject(u.user.id)
        .setIssuer('viaucloudy')
        .setIssuedAt(Math.floor(Date.now() / 1000) - 7200)
        .setExpirationTime(Math.floor(Date.now() / 1000) - 3600)
        .sign(key);
      expect((await t.app.inject({ method: 'GET', url: url(a.sessionId, expired) })).statusCode).toBe(401);
      const mallory = await t.createUser();
      const foreign = await t.app.services.tokens.signStream({ sub: mallory.user.id, psid: a.sessionId });
      expect((await t.app.inject({ method: 'GET', url: url(a.sessionId, foreign) })).statusCode).toBe(403);
      expect((await t.app.inject({ method: 'GET', url: url(a.sessionId, a.streamToken) })).statusCode).toBe(200);
      await stop(u.token, a.sessionId, 0);
      const ended = await t.app.inject({ method: 'GET', url: url(a.sessionId, a.streamToken) });
      expect(ended.statusCode).toBe(410);
      expect(ended.json().error.code).toBe('stream_ended');
      // HLS routes on a direct-play session do not exist
      expect((await t.app.inject({ method: 'GET', url: `/api/v1/stream/${b.sessionId}/master.m3u8?token=${b.streamToken}` })).statusCode).toBe(404);
    });
  });

  describe('PlaybackService (admin / cross-module)', () => {
    it('lists active sessions with names and stops sessions / users', async () => {
      const u = await t.createUser({ plan: { slug: 'quad', maxStreams: 4 } });
      const tv = await otherDevice(u, 'Bedroom TV');
      const lib = await seedLibrary(t, 'shows');
      const { title: series } = await seedShow(t, { libraryId: lib.id, episodes: [{ season: 2, episode: 5, file: mp4 }] });
      const { title } = await movie();
      const a = (await start(u.token, { titleId: title.id })).json<PlaybackInfo>();
      const b = (await start(tv, { titleId: series.id, capabilities: { ...HLS_ONLY_CAPS, videoCodecs: ['vp9'] } })).json<PlaybackInfo>();
      const list = await service.activeSessions();
      expect(list.map((s) => s.id).sort()).toEqual([a.sessionId, b.sessionId].sort());
      const tvSession = list.find((s) => s.id === b.sessionId)!;
      expect(tvSession).toMatchObject({
        userId: u.user.id,
        userEmail: u.user.email,
        profileId: u.profileId,
        deviceName: 'Bedroom TV',
        platform: 'android_tv',
        titleId: series.id,
        titleName: series.title,
        episodeLabel: 'S2:E5 · Episode 5',
        method: 'transcode',
        quality: '480p',
        state: 'starting',
        transcode: { videoCodec: 'h264', audioCodec: 'copy (aac)', hwAccel: 'none', speed: null },
      });
      expect(list.find((s) => s.id === a.sessionId)!.transcode).toBeNull();
      expect(await service.activeSessions(u.user.id)).toHaveLength(2);
      expect(await service.activeSessions('00000000-0000-4000-8000-000000000000')).toHaveLength(0);

      await service.stopSession(a.sessionId, 'killed_by_admin');
      expect((await heartbeat(u.token, a.sessionId, 1_000)).json()).toEqual({ ok: true, stop: { reason: 'killed_by_admin' } });
      await service.stopUserSessions(u.user.id, 'account_disabled');
      expect(await sessionRow(b.sessionId)).toMatchObject({ state: 'ended', endReason: 'account_disabled' });
      expect(await service.activeSessions()).toHaveLength(0);
      // Profiles module stops streams of a deleted profile through this service
      const p2 = await t.db.insert(profiles).values({ userId: u.user.id, name: 'Second' }).returning();
      expect(p2).toHaveLength(1);
    });

    it('the reaper ends sessions with stale heartbeats (job playback.reap, every minute)', async () => {
      expect(t.jobs.scheduled).toContainEqual(expect.objectContaining({ name: 'playback.reap', cron: '* * * * *' }));
      const u = await t.createUser({ plan: { slug: 'r', maxStreams: 3 } });
      const tv = await otherDevice(u);
      const { title } = await movie();
      const stale = (await start(u.token, { titleId: title.id })).json<PlaybackInfo>();
      const live = (await start(tv, { titleId: title.id })).json<PlaybackInfo>();
      await elapse(stale.sessionId, 3 * 60_000);
      await t.jobs.run('playback.reap', {});
      expect(await sessionRow(stale.sessionId)).toMatchObject({ state: 'ended', endReason: 'timeout' });
      expect((await sessionRow(live.sessionId)).endedAt).toBeNull();
      expect((await heartbeat(u.token, stale.sessionId, 1)).json()).toEqual({ ok: true, stop: { reason: 'timeout' } });
    });

    it('the reaper query is served by a partial index over open sessions', async () => {
      const rows = await t.db.execute<{ indexdef: string }>(sql`select indexdef from pg_indexes where indexname = 'playback_sessions_open_heartbeat_idx'`);
      expect(rows.rows[0]?.indexdef).toMatch(/\(last_heartbeat_at\) WHERE \(ended_at IS NULL\)/);
    });
  });

  describe('hardening', () => {
    const progressOf = async (profileId: string, titleId: string) =>
      (await t.db.select().from(watchProgress).where(and(eq(watchProgress.profileId, profileId), eq(watchProgress.titleId, titleId))))[0];
    const switchTo = (token: string, sessionId: string, body: Record<string, unknown>) =>
      t.app.inject({ method: 'POST', url: `/api/v1/playback/${sessionId}/switch`, headers: t.bearer(token), payload: body });

    it('positions beyond the int4 columns are rejected with 400 instead of failing in the database', async () => {
      const u = await t.createUser();
      const { title } = await movie();
      const info = (await start(u.token, { titleId: title.id })).json<PlaybackInfo>();
      for (const res of [
        await heartbeat(u.token, info.sessionId, 3_000_000_000),
        await stop(u.token, info.sessionId, 3_000_000_000),
        await switchTo(u.token, info.sessionId, { positionMs: 3_000_000_000 }),
        await start(u.token, { titleId: title.id, startPositionMs: 3_000_000_000 }),
        await t.app.inject({
          method: 'PUT',
          url: '/api/v1/playback/progress',
          headers: t.bearer(u.token),
          payload: { items: [{ titleId: title.id, positionMs: 1, durationMs: 3_000_000_000, watchedAt: new Date().toISOString() }] },
        }),
      ]) {
        expect(res.statusCode).toBe(400);
        expect(res.json().error.code).toBe('validation_failed');
      }
    });

    it('concurrent or retried heartbeats never count the same stretch as watched twice', async () => {
      const u = await t.createUser();
      const { title } = await movie();
      const info = (await start(u.token, { titleId: title.id })).json<PlaybackInfo>();
      await elapse(info.sessionId, 10_000);
      const results = await Promise.all([1, 2, 3].map(() => heartbeat(u.token, info.sessionId, 4_000)));
      for (const r of results) expect(r.json()).toEqual({ ok: true });
      expect(await sessionRow(info.sessionId)).toMatchObject({ positionMs: 4_000, watchedMs: 4_000 });
    });

    it('a plan downgrade stops the newest streams on their next heartbeat; the oldest keeps playing', async () => {
      const plan = await t.createPlan({ maxStreams: 3 });
      const u = await t.createUser({ plan: plan.slug });
      const tv = await otherDevice(u, 'TV');
      const tablet = await otherDevice(u, 'Tablet');
      const { title } = await movie();
      const a = (await start(u.token, { titleId: title.id })).json<PlaybackInfo>();
      const b = (await start(tv, { titleId: title.id })).json<PlaybackInfo>();
      const c = (await start(tablet, { titleId: title.id })).json<PlaybackInfo>();
      for (const [id, ago] of [[a.sessionId, 3_000], [b.sessionId, 2_000], [c.sessionId, 1_000]] as const) {
        await t.db.update(playbackSessions).set({ startedAt: new Date(Date.now() - ago) }).where(eq(playbackSessions.id, id));
      }
      // Within the plan nothing changes.
      expect((await heartbeat(tablet, c.sessionId, 2_000)).json()).toEqual({ ok: true });
      await t.db.update(plans).set({ maxStreams: 1 }).where(eq(plans.id, plan.id));
      t.app.services.entitlements.invalidate(u.user.id);
      expect((await heartbeat(tablet, c.sessionId, 3_000)).json()).toEqual({ ok: true, stop: { reason: 'stream_limit_reached' } });
      expect((await heartbeat(tv, b.sessionId, 3_000)).json()).toEqual({ ok: true, stop: { reason: 'stream_limit_reached' } });
      expect((await heartbeat(u.token, a.sessionId, 3_000)).json()).toEqual({ ok: true });
      expect(await sessionRow(c.sessionId)).toMatchObject({ state: 'ended', endReason: 'stream_limit_reached' });
      expect((await sessionRow(a.sessionId)).endedAt).toBeNull();
    });

    it('a stale transcode only comes back while a transcoder slot is free', async () => {
      await t.app.services.settings.set('transcoding.maxConcurrent', 1);
      const a = await t.createUser();
      const b = await t.createUser();
      const { title } = await movie();
      const caps = { ...HLS_ONLY_CAPS, videoCodecs: ['vp9'] };
      const first = (await start(a.token, { titleId: title.id, capabilities: caps })).json<PlaybackInfo>();
      expect(first.method).toBe('transcode');
      // A stale session holds no transcoder slot: someone else may take it ...
      await elapse(first.sessionId, 10 * 60_000);
      expect((await start(b.token, { titleId: title.id, capabilities: caps })).statusCode).toBe(200);
      // ... and the sleeper cannot squeeze back in above transcoding.maxConcurrent.
      expect((await heartbeat(a.token, first.sessionId, 2_000)).json()).toEqual({ ok: true, stop: { reason: 'transcode_limit_reached' } });
      expect(await sessionRow(first.sessionId)).toMatchObject({ state: 'ended', endReason: 'transcode_limit_reached' });
    });

    it('a late stop from a timed-out session keeps the newer resume point another device saved meanwhile', async () => {
      const u = await t.createUser({ plan: { slug: 'pair', maxStreams: 2 } });
      const tv = await otherDevice(u);
      const { title } = await movie();
      const phone = (await start(u.token, { titleId: title.id })).json<PlaybackInfo>();
      await elapse(phone.sessionId, 10_000);
      await heartbeat(u.token, phone.sessionId, 3_000);
      await elapse(phone.sessionId, 10 * 60_000);
      await t.jobs.run('playback.reap', {}); // the phone went to sleep → timeout
      const living = (await start(tv, { titleId: title.id })).json<PlaybackInfo>();
      expect(living.startPositionMs).toBe(3_000);
      await elapse(living.sessionId, 5_000);
      await heartbeat(tv, living.sessionId, 7_000);
      // The phone wakes up and reports its stale final position: the TV's newer one wins.
      expect((await stop(u.token, phone.sessionId, 3_500)).statusCode).toBe(200);
      expect((await progressOf(u.profileId, title.id))!.positionMs).toBe(7_000);
      // When nobody else watched since the timeout, the late stop still saves the final position.
      await stop(tv, living.sessionId, 7_500);
      const { title: other } = await movie();
      const solo = (await start(u.token, { titleId: other.id })).json<PlaybackInfo>();
      await elapse(solo.sessionId, 10_000);
      await heartbeat(u.token, solo.sessionId, 2_000);
      // Ten minutes pass: move the session's last heartbeat and the resume point it wrote back in time together.
      const asleep = new Date(Date.now() - 10 * 60_000);
      await t.db.update(playbackSessions).set({ lastHeartbeatAt: asleep }).where(eq(playbackSessions.id, solo.sessionId));
      await t.db.update(watchProgress).set({ updatedAt: asleep }).where(eq(watchProgress.titleId, other.id));
      await t.jobs.run('playback.reap', {});
      await stop(u.token, solo.sessionId, 5_000);
      expect((await progressOf(u.profileId, other.id))!.positionMs).toBe(5_000);
    });

    it('a sleeper refused its slot back does not overwrite the resume point of the stream that took the slot', async () => {
      const u = await t.createUser({ plan: { slug: 'one-slot', maxStreams: 1 } });
      const tv = await otherDevice(u);
      const { title } = await movie();
      const phone = (await start(u.token, { titleId: title.id })).json<PlaybackInfo>();
      await elapse(phone.sessionId, 10_000);
      await heartbeat(u.token, phone.sessionId, 3_000);
      await elapse(phone.sessionId, 10 * 60_000); // asleep, not reaped yet → its slot is free
      const living = (await start(tv, { titleId: title.id })).json<PlaybackInfo>();
      expect(living.startPositionMs).toBe(3_000);
      await elapse(living.sessionId, 5_000);
      await heartbeat(tv, living.sessionId, 7_000);
      expect((await heartbeat(u.token, phone.sessionId, 3_500)).json()).toEqual({ ok: true, stop: { reason: 'stream_limit_reached' } });
      expect((await progressOf(u.profileId, title.id))!.positionMs).toBe(7_000);
      // The final stop of the refused player changes nothing either.
      await stop(u.token, phone.sessionId, 3_600);
      expect((await progressOf(u.profileId, title.id))!.positionMs).toBe(7_000);
    });

    it('switch: needs a profile; concurrent switches get distinct generations; a stale session cannot switch into a taken slot', async () => {
      const u = await t.createUser({ plan: { slug: 'solo', maxStreams: 1 } });
      const tv = await otherDevice(u);
      const { title } = await movie({ file: mkv });
      const info = (await start(u.token, { titleId: title.id })).json<PlaybackInfo>();
      expect(info.method).toBe('direct_stream');
      const noProfile = await switchTo(u.accountToken, info.sessionId, { positionMs: 0 });
      expect(noProfile.statusCode).toBe(403);
      expect(noProfile.json().error.code).toBe('profile_required');

      const [r1, r2] = await Promise.all([
        switchTo(u.token, info.sessionId, { positionMs: 1_000, audioStreamIndex: 2 }),
        switchTo(u.token, info.sessionId, { positionMs: 1_000, audioStreamIndex: 1 }),
      ]);
      const generations = [r1, r2].map((r) => /&v=(\d+)$/.exec(r.json<PlaybackInfo>().streamUrl)![1]);
      expect(generations.sort()).toEqual(['1', '2']);
      const stored = (await sessionRow(info.sessionId)).decision as { generation: number; audioStreamIndex: number };
      expect(stored.generation).toBe(2);
      // The master playlist always points at the stored generation.
      const master = await t.app.inject({ method: 'GET', url: `/api/v1/stream/${info.sessionId}/master.m3u8?token=${info.streamToken}` });
      expect(master.body).toContain('v2/index.m3u8?token=');

      await elapse(info.sessionId, 10 * 60_000);
      expect((await start(tv, { titleId: title.id })).statusCode).toBe(200);
      const late = await switchTo(u.token, info.sessionId, { positionMs: 2_000 });
      expect(late.statusCode).toBe(409);
      expect(late.json().error.code).toBe('stream_limit_reached');
      expect(await sessionRow(info.sessionId)).toMatchObject({ state: 'ended', endReason: 'stream_limit_reached' });
    });

    it('stream URLs (they carry the token) stay out of the request log; other routes still log', async () => {
      const lines: string[] = [];
      const stream = new Writable({
        write(chunk, _enc, cb) {
          lines.push(String(chunk));
          cb();
        },
      });
      const config = testConfig({ mediaRoots: t.config.mediaRoots, transcodeDir: t.config.transcodeDir });
      const db = createDb(config.databaseUrl, { max: 2 });
      const logged = await buildApp({ config, db, jobs: 'inline', logger: { level: 'info', stream } });
      try {
        await logged.ready();
        const u = await t.createUser();
        const { title } = await movie();
        const res = await logged.inject({ method: 'POST', url: '/api/v1/playback/start', headers: t.bearer(u.token), payload: { titleId: title.id, capabilities: BROWSER_CAPS } });
        const info = res.json<PlaybackInfo>();
        expect((await logged.inject({ method: 'GET', url: info.streamUrl, headers: { range: 'bytes=0-9' } })).statusCode).toBe(206);
        expect((await logged.inject({ method: 'GET', url: `/api/v1/stream/${info.sessionId}/file?token=garbage` })).statusCode).toBe(401);
        const log = lines.join('');
        expect(log).toContain('/api/v1/playback/start');
        expect(log).not.toContain('/stream/');
        expect(log).not.toContain(info.streamToken);
      } finally {
        await logged.close();
        await db.close();
      }
    });
  });
});
