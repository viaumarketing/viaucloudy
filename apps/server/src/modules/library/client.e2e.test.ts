import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { App } from '../../app';
import { createTestContext, type TestContext } from '../../../test/helpers';
// The typed client ships TypeScript source; import just the pieces this module owns.
import { ApiError, HttpClient } from '../../../../../packages/api-client/src/http';
import { LibraryApi } from '../../../../../packages/api-client/src/library';
import { mediaRoot, placeVideo } from './test-support';

/** A `fetch` that routes into `app.inject`. */
function injectFetch(app: App): typeof fetch {
  return async (input, init) => {
    const url = new URL(String(input));
    const res = await app.inject({
      method: (init?.method ?? 'GET') as 'GET',
      url: url.pathname + url.search,
      headers: init?.headers as Record<string, string>,
      payload: init?.body as string | undefined,
    });
    return new Response(res.statusCode === 204 ? null : res.rawPayload, {
      status: res.statusCode,
      headers: { 'content-type': String(res.headers['content-type'] ?? 'application/json') },
    });
  };
}

describe('api-client LibraryApi ↔ server', () => {
  let t: TestContext;
  let root: string;
  beforeAll(async () => {
    t = await createTestContext();
    root = await mediaRoot(t);
  });
  afterAll(() => t.close());
  beforeEach(async () => {
    await t.reset();
    t.jobs.autoRun = false;
    t.jobs.enqueued.length = 0;
  });

  it('drives the whole admin flow through the typed client', async () => {
    const admin = await t.createUser({ role: 'admin' });
    const http = new HttpClient({ baseUrl: 'http://nas.local', identity: { platform: 'web', deviceName: 'Admin' }, fetch: injectFetch(t.app) });
    await http.storeTokens({ accessToken: admin.token });
    const api = new LibraryApi(http);

    const dir = path.join(root, 'client-movies');
    await placeVideo(`${dir}/Alien (1979)/Alien (1979).mkv`);
    await placeVideo(`${dir}/Odd/clip.mkv`);
    await mkdir(`${dir}/Empty`, { recursive: true });

    const roots = await api.browse();
    expect(roots.roots).toEqual([root]);
    const listing = await api.browse(dir);
    expect(listing.entries.map((e) => [e.name, e.mediaFileCount])).toEqual([
      ['Alien (1979)', 1],
      ['Empty', 0],
      ['Odd', 1],
    ]);

    const lib = await api.create({ name: 'Movies', type: 'movies', paths: [dir] });
    expect(lib.scan.state).toBe('queued');
    await t.jobs.run('library.scan', { libraryId: lib.id });

    expect((await api.list()).map((l) => [l.name, l.titleCount, l.fileCount])).toEqual([['Movies', 2, 2]]);
    expect((await api.get(lib.id)).scan.lastSummary).toMatchObject({ filesAdded: 2 });
    expect((await api.scanStatus())[0]).toMatchObject({ libraryId: lib.id, state: 'idle' });

    const updated = await api.update(lib.id, { name: 'Films', watchForChanges: false });
    expect(updated).toMatchObject({ name: 'Films', watchForChanges: false });

    const page = await api.mediaFiles({ libraryId: lib.id, limit: 1 });
    expect(page.items).toHaveLength(1);
    expect(page.nextCursor).not.toBeNull();
    const next = await api.mediaFiles({ libraryId: lib.id, limit: 1, cursor: page.nextCursor });
    expect(next.items[0]!.id).not.toBe(page.items[0]!.id);

    const alien = [...page.items, ...next.items].find((f) => f.path.endsWith('Alien (1979).mkv'))!;
    const clip = [...page.items, ...next.items].find((f) => f.path.endsWith('clip.mkv'))!;
    expect(await api.assignMediaFile(clip.id, { titleId: alien.titleId! })).toEqual({ ok: true });
    expect(await api.ignoreMediaFile(alien.id)).toEqual({ ok: true });
    expect((await api.mediaFiles({ status: 'ignored' })).items.map((f) => f.id)).toEqual([alien.id]);

    expect(await api.scan(lib.id, { full: true })).toEqual({ ok: true });
    expect(await api.scanAll()).toEqual({ ok: true });
    expect(t.jobs.enqueued.filter((j) => j.name === 'library.scan').at(-1)).toEqual({
      name: 'library.scan',
      data: { libraryId: lib.id, full: true },
    });

    await expect(api.browse('/etc')).rejects.toMatchObject({ status: 403, code: 'forbidden' });
    await expect(api.create({ name: 'Bad', type: 'shows', paths: ['/nope'] })).rejects.toBeInstanceOf(ApiError);

    expect(await api.remove(lib.id)).toEqual({ ok: true });
    expect(await api.list()).toEqual([]);
  });
});
