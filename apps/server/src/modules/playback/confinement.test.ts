import { copyFile, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlaybackInfo } from '@viaucloudy/contracts';
import { createSrt } from '../../../test/media';
import { createTestContext, type TestContext } from '../../../test/helpers';
import { devices, mediaFiles } from '../../db/schema';
import { resolveInMediaRoots } from './media-paths';
import { playbackRaceError } from './race-errors';
import type { PlaybackModuleService } from './service';
import { BROWSER_CAPS, sampleVideo, seedExternalSubtitle, seedLibrary, seedMovie } from './test-support';

describe('resolveInMediaRoots', () => {
  let dir: string;
  let root: string;
  let outside: string;

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'viaucloudy-roots-'));
    root = path.join(dir, 'media');
    outside = path.join(dir, 'private');
    await mkdir(path.join(root, 'movies'), { recursive: true });
    await mkdir(outside, { recursive: true });
    await writeFile(path.join(root, 'movies', 'film.mkv'), 'x');
    await writeFile(path.join(outside, 'secret.mkv'), 'x');
    await symlink(path.join(outside, 'secret.mkv'), path.join(root, 'movies', 'escape.mkv'));
    await symlink(outside, path.join(root, 'linked-folder'));
    await symlink(path.join(root, 'movies', 'film.mkv'), path.join(root, 'alias.mkv'));
    await symlink(root, path.join(dir, 'media-link'));
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it('accepts files inside a root and returns their real path', async () => {
    const film = path.join(root, 'movies', 'film.mkv');
    expect(await resolveInMediaRoots(film, [root])).toEqual({ ok: true, path: film });
    // A link that stays inside the roots resolves to its target.
    expect(await resolveInMediaRoots(path.join(root, 'alias.mkv'), [root])).toEqual({ ok: true, path: film });
  });

  it('rejects symlinked files and folders whose target is outside every root', async () => {
    expect(await resolveInMediaRoots(path.join(root, 'movies', 'escape.mkv'), [root])).toEqual({ ok: false, reason: 'outside_media_roots' });
    expect(await resolveInMediaRoots(path.join(root, 'linked-folder', 'secret.mkv'), [root])).toEqual({ ok: false, reason: 'outside_media_roots' });
    expect(await resolveInMediaRoots(path.join(root, '..', 'private', 'secret.mkv'), [root])).toEqual({ ok: false, reason: 'outside_media_roots' });
    // Another configured root makes the same target legitimate.
    expect(await resolveInMediaRoots(path.join(root, 'movies', 'escape.mkv'), [root, outside])).toMatchObject({ ok: true });
  });

  it('matches a root that is itself a symlink by its target, and reports missing files', async () => {
    expect(await resolveInMediaRoots(path.join(root, 'movies', 'film.mkv'), [path.join(dir, 'media-link')])).toMatchObject({ ok: true });
    expect(await resolveInMediaRoots(path.join(root, 'movies', 'nope.mkv'), [root])).toEqual({ ok: false, reason: 'unavailable' });
  });
});

describe('playbackRaceError', () => {
  const fk = (constraint: string) => Object.assign(new Error('insert or update violates foreign key constraint'), { code: '23503', constraint });

  it('maps foreign-key violations on who is watching to 401 and on content to 404', () => {
    expect(playbackRaceError(fk('playback_sessions_device_id_devices_id_fk'))).toMatchObject({ statusCode: 401, code: 'unauthorized' });
    expect(playbackRaceError(fk('playback_sessions_user_id_users_id_fk'))).toMatchObject({ statusCode: 401 });
    expect(playbackRaceError(fk('watch_history_profile_id_profiles_id_fk'))).toMatchObject({ statusCode: 401 });
    expect(playbackRaceError(fk('playback_sessions_media_file_id_media_files_id_fk'))).toMatchObject({ statusCode: 404, code: 'not_found' });
    expect(playbackRaceError(fk('watch_history_episode_id_episodes_id_fk'))).toMatchObject({ statusCode: 404 });
    // drizzle wraps the driver error in `cause`.
    expect(playbackRaceError(Object.assign(new Error('Failed query'), { cause: fk('playback_sessions_device_id_devices_id_fk') }))).toMatchObject({
      statusCode: 401,
    });
  });

  it('leaves every other error alone', () => {
    expect(playbackRaceError(Object.assign(new Error('duplicate'), { code: '23505' }))).toBeNull();
    expect(playbackRaceError(new Error('boom'))).toBeNull();
    expect(playbackRaceError(null)).toBeNull();
  });
});

describe('playback file selection and confinement', () => {
  let t: TestContext;
  let service: PlaybackModuleService;
  let mp4: string;
  let outsideDir: string;
  let warn: ReturnType<typeof vi.spyOn>;

  beforeAll(async () => {
    t = await createTestContext();
    service = t.app.services.playback as PlaybackModuleService;
    mp4 = await sampleVideo(t, 'confined.mp4');
    outsideDir = path.join(path.dirname(t.config.mediaRoots[0]!), 'outside-media');
    await mkdir(outsideDir, { recursive: true });
  });
  afterAll(() => t.close());
  beforeEach(async () => {
    await t.reset();
    const log = (service as unknown as { deps: { log: FastifyBaseLogger } }).deps.log;
    warn = vi.spyOn(log, 'warn');
    warn.mockClear();
  });

  const start = (token: string, body: Record<string, unknown>) =>
    t.app.inject({ method: 'POST', url: '/api/v1/playback/start', headers: t.bearer(token), payload: { capabilities: BROWSER_CAPS, ...body } });
  const escapeWarnings = () => warn.mock.calls.filter((c: unknown[]) => String(c[1]).includes('outside MEDIA_ROOTS'));

  /** A real video outside MEDIA_ROOTS and a symlink to it inside the movies library. */
  async function escapingLink(name: string): Promise<{ link: string; target: string }> {
    const target = path.join(outsideDir, `${name}.mp4`);
    await copyFile(mp4, target);
    const lib = path.join(t.config.mediaRoots[0]!, 'movies');
    await mkdir(lib, { recursive: true });
    const link = path.join(lib, `${name}.mp4`);
    await rm(link, { force: true });
    await symlink(target, link);
    return { link, target };
  }

  it('skips media files whose probe failed', async () => {
    const u = await t.createUser();
    const lib = await seedLibrary(t, 'movies');
    // The broken file would win on resolution if it were considered.
    const { title, files } = await seedMovie(t, {
      libraryId: lib.id,
      files: [{ path: mp4, media: { height: 1080, width: 1920, probeError: 'moov atom not found' } }, { path: mp4 }],
    });
    const res = await start(u.token, { titleId: title.id });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json<PlaybackInfo>().mediaFileId).toBe(files[1]!.id);

    const explicit = await start(u.token, { titleId: title.id, mediaFileId: files[0]!.id });
    expect(explicit.statusCode).toBe(404);
    expect(explicit.json().error.code).toBe('not_found');

    await t.db.update(mediaFiles).set({ probeError: 'Invalid data found when processing input' }).where(eq(mediaFiles.id, files[1]!.id));
    expect((await start(u.token, { titleId: title.id })).statusCode).toBe(404);
  });

  it('skips missing files', async () => {
    const u = await t.createUser();
    const lib = await seedLibrary(t, 'movies');
    const { title, files } = await seedMovie(t, { libraryId: lib.id, files: [{ path: mp4, media: { isMissing: true, height: 1080 } }, { path: mp4 }] });
    expect((await start(u.token, { titleId: title.id })).json<PlaybackInfo>().mediaFileId).toBe(files[1]!.id);
  });

  it('answers 404 (and logs a warning) for a library file that symlinks outside MEDIA_ROOTS', async () => {
    const u = await t.createUser();
    const lib = await seedLibrary(t, 'movies');
    const { link, target } = await escapingLink('escape');
    const { title } = await seedMovie(t, { libraryId: lib.id, files: [{ path: link, probeFrom: target }] });

    const res = await start(u.token, { titleId: title.id });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('not_found');
    expect(escapeWarnings()).toHaveLength(1);
    expect(escapeWarnings()[0]![0]).toMatchObject({ path: link });
  });

  it('falls back to another version when one version escapes the roots', async () => {
    const u = await t.createUser();
    const lib = await seedLibrary(t, 'movies');
    const { link, target } = await escapingLink('escape-hd');
    const { title, files } = await seedMovie(t, {
      libraryId: lib.id,
      files: [{ path: link, probeFrom: target, media: { height: 1080, width: 1920 } }, { path: mp4 }],
    });
    const res = await start(u.token, { titleId: title.id });
    expect(res.statusCode).toBe(200);
    expect(res.json<PlaybackInfo>().mediaFileId).toBe(files[1]!.id);
  });

  it('plays a symlink whose target stays inside MEDIA_ROOTS', async () => {
    const u = await t.createUser();
    const lib = await seedLibrary(t, 'movies');
    const link = path.join(t.config.mediaRoots[0]!, 'movies', 'alias.mp4');
    await rm(link, { force: true });
    await symlink(mp4, link);
    const { title } = await seedMovie(t, { libraryId: lib.id, files: [{ path: link, probeFrom: mp4 }] });
    const info = (await start(u.token, { titleId: title.id })).json<PlaybackInfo>();
    const res = await t.app.inject({ method: 'GET', url: info.streamUrl, headers: { range: 'bytes=0-9' } });
    expect(res.statusCode).toBe(206);
    expect(escapeWarnings()).toHaveLength(0);
  });

  it('re-checks the real path on every stream request (file replaced by an escaping link mid-session)', async () => {
    const u = await t.createUser();
    const lib = await seedLibrary(t, 'movies');
    const file = path.join(t.config.mediaRoots[0]!, 'movies', 'swapped.mp4');
    await copyFile(mp4, file);
    const { title } = await seedMovie(t, { libraryId: lib.id, files: [{ path: file, probeFrom: mp4 }] });
    const info = (await start(u.token, { titleId: title.id })).json<PlaybackInfo>();
    expect((await t.app.inject({ method: 'GET', url: info.streamUrl, headers: { range: 'bytes=0-9' } })).statusCode).toBe(206);

    const { target } = await escapingLink('swap-target');
    await rm(file);
    await symlink(target, file);
    const res = await t.app.inject({ method: 'GET', url: info.streamUrl });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('not_found');
    expect(escapeWarnings()).toHaveLength(1);
  });

  it('refuses sidecar subtitles that symlink outside MEDIA_ROOTS', async () => {
    const u = await t.createUser();
    const lib = await seedLibrary(t, 'movies');
    const { title, files } = await seedMovie(t, { libraryId: lib.id, files: [{ path: mp4 }] });
    const dir = path.dirname(files[0]!.path);
    const good = await createSrt(path.join(dir, 'confined.good.en.srt'), [[1, 2, 'Hello']]);
    const secret = await createSrt(path.join(outsideDir, 'secret.srt'), [[1, 2, 'Not for you']]);
    const linked = path.join(dir, 'confined.linked.de.srt');
    await rm(linked, { force: true });
    await symlink(secret, linked);
    const goodRow = await seedExternalSubtitle(t, files[0]!.id, good, { language: 'en' });
    const badRow = await seedExternalSubtitle(t, files[0]!.id, linked, { language: 'de' });

    const info = (await start(u.token, { titleId: title.id, subtitle: null })).json<PlaybackInfo>();
    const url = (id: string) => info.subtitleTracks.find((s) => s.id === id)!.url!;
    const ok = await t.app.inject({ method: 'GET', url: url(goodRow.id) });
    expect(ok.statusCode).toBe(200);
    expect(ok.body).toContain('Hello');
    const refused = await t.app.inject({ method: 'GET', url: url(badRow.id) });
    expect(refused.statusCode).toBe(404);
    expect(refused.body).not.toContain('Not for you');
    expect(escapeWarnings()).toHaveLength(1);
  });

  it('answers 401, not 500, when the device is signed out while the stream starts', async () => {
    const u = await t.createUser();
    const lib = await seedLibrary(t, 'movies');
    const { title } = await seedMovie(t, { libraryId: lib.id, files: [{ path: mp4 }] });
    // Delete the device row after authentication passed, right before the session insert.
    const internals = service as unknown as { settingsSnapshot: () => Promise<unknown> };
    const original = internals.settingsSnapshot.bind(service);
    const spy = vi.spyOn(internals, 'settingsSnapshot').mockImplementationOnce(async () => {
      await t.db.delete(devices).where(eq(devices.id, u.deviceId));
      return original();
    });
    try {
      const res = await start(u.token, { titleId: title.id });
      expect(res.statusCode, res.body).toBe(401);
      expect(res.json().error.code).toBe('unauthorized');
    } finally {
      spy.mockRestore();
    }
  });
});
