import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminCollection, AdminCollectionDetail } from '@viaucloudy/contracts';
import { createTestContext, type TestContext, type TestUser } from '../../../test/helpers';
import { auditLog, collectionItems, collections, titles } from '../../db/schema';
import { requester, seedLibrary, seedMovie } from './test-support';

describe('admin collections', () => {
  let t: TestContext;
  let req: ReturnType<typeof requester>;
  let admin: TestUser;
  let ids: { a: string; b: string; c: string };

  beforeAll(async () => {
    t = await createTestContext();
    req = requester(t);
  });
  afterAll(() => t.close());
  afterEach(() => vi.restoreAllMocks());
  beforeEach(async () => {
    await t.reset();
    admin = await t.createUser({ role: 'admin', plan: null });
    const lib = await seedLibrary(t);
    const [a, b, c] = [await seedMovie(t, lib, { title: 'Alien' }), await seedMovie(t, lib, { title: 'Blade Runner' }), await seedMovie(t, lib, { title: 'Contact' })];
    ids = { a: a.title.id, b: b.title.id, c: c.title.id };
  });

  const create = (body: unknown) => req('POST', '/admin/collections', admin.token, body);

  it('creates a collection with ordered, de-duplicated titles and a unique slug', async () => {
    const res = await create({ name: 'Sci-Fi Classics!', description: ' Timeless ', showOnHome: true, sortOrder: 2, titleIds: [ids.c, ids.a, ids.c] });
    expect(res.statusCode).toBe(200);
    const col = res.json<AdminCollectionDetail>();
    expect(col).toMatchObject({
      name: 'Sci-Fi Classics!',
      slug: 'sci-fi-classics',
      description: 'Timeless',
      kind: 'manual',
      showOnHome: true,
      sortOrder: 2,
      titleCount: 2,
      titleIds: [ids.c, ids.a],
    });
    expect(col.titles.map((x) => x.title)).toEqual(['Contact', 'Alien']);

    // Same name → next free slug; defaults applied.
    const again = (await create({ name: 'Sci-fi classics' })).json<AdminCollectionDetail>();
    expect(again).toMatchObject({ slug: 'sci-fi-classics-2', showOnHome: false, sortOrder: 0, description: null, titleIds: [] });
    // A name without ASCII letters still gets a slug.
    expect((await create({ name: '名作' })).json<AdminCollectionDetail>().slug).toBe('collection');
  });

  it('lists collections by sortOrder then name, with title counts and kind filter', async () => {
    await create({ name: 'Zeta', sortOrder: 1, titleIds: [ids.a] });
    await create({ name: 'Alpha', sortOrder: 1 });
    await create({ name: 'First', sortOrder: -5, titleIds: [ids.a, ids.b, ids.c] });
    await t.db.insert(collections).values({ name: 'Alien Collection', slug: 'tmdb-8091-alien-collection', kind: 'tmdb', tmdbCollectionId: 8091, sortOrder: 0 });

    const all = (await req('GET', '/admin/collections', admin.token)).json<AdminCollection[]>();
    expect(all.map((c) => [c.name, c.titleCount])).toEqual([
      ['First', 3],
      ['Alien Collection', 0],
      ['Alpha', 0],
      ['Zeta', 1],
    ]);
    const tmdb = (await req('GET', '/admin/collections?kind=tmdb', admin.token)).json<AdminCollection[]>();
    expect(tmdb.map((c) => c.kind)).toEqual(['tmdb']);
  });

  it('updates fields, reorders / replaces titles and regenerates the slug on rename', async () => {
    const col = (await create({ name: 'Night', titleIds: [ids.a, ids.b] })).json<AdminCollectionDetail>();
    await create({ name: 'Late Night' });

    const reordered = await req('PATCH', `/admin/collections/${col.id}`, admin.token, { titleIds: [ids.b, ids.c, ids.a] });
    expect(reordered.json<AdminCollectionDetail>().titleIds).toEqual([ids.b, ids.c, ids.a]);

    const renamed = await req('PATCH', `/admin/collections/${col.id}`, admin.token, { name: 'Late Night', showOnHome: true, description: '' });
    expect(renamed.json<AdminCollectionDetail>()).toMatchObject({ name: 'Late Night', slug: 'late-night-2', showOnHome: true, description: null });
    // Renaming to its own name keeps its slug.
    const same = await req('PATCH', `/admin/collections/${col.id}`, admin.token, { name: 'Late Night' });
    expect(same.json<AdminCollectionDetail>().slug).toBe('late-night-2');

    const emptied = await req('PATCH', `/admin/collections/${col.id}`, admin.token, { titleIds: [] });
    expect(emptied.json<AdminCollectionDetail>()).toMatchObject({ titleIds: [], titleCount: 0 });
    expect(await t.db.select().from(collectionItems).where(eq(collectionItems.collectionId, col.id))).toEqual([]);
  });

  it('validates titles and input; 404s for unknown collections', async () => {
    const unknown = '00000000-0000-4000-8000-000000000000';
    const res = await create({ name: 'Broken', titleIds: [ids.a, unknown] });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.details.unknownTitleIds).toEqual([unknown]);
    expect(await t.db.select().from(collections)).toEqual([]);

    expect((await create({ name: '' })).statusCode).toBe(400);
    expect((await create({ name: 'X', titleIds: ['nope'] })).statusCode).toBe(400);
    expect((await req('GET', `/admin/collections/${unknown}`, admin.token)).statusCode).toBe(404);
    expect((await req('PATCH', `/admin/collections/${unknown}`, admin.token, { name: 'Y' })).statusCode).toBe(404);
    expect((await req('DELETE', `/admin/collections/${unknown}`, admin.token)).statusCode).toBe(404);
  });

  it('answers 400 (not 500) when a title disappears between validation and the write', async () => {
    const col = (await create({ name: 'Racy', titleIds: [ids.a] })).json<AdminCollectionDetail>();
    // A library rescan deletes "Blade Runner" right after the ids were checked, before the items are written.
    const transaction = t.app.db.transaction.bind(t.app.db);
    vi.spyOn(t.app.db, 'transaction').mockImplementationOnce(async (fn, config) => {
      await t.db.delete(titles).where(eq(titles.id, ids.b));
      return transaction(fn, config);
    });
    const res = await req('PATCH', `/admin/collections/${col.id}`, admin.token, { name: 'Racy 2', titleIds: [ids.b, ids.a] });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('validation_failed');
    // Rolled back: name and items unchanged.
    expect((await req('GET', `/admin/collections/${col.id}`, admin.token)).json<AdminCollectionDetail>()).toMatchObject({
      name: 'Racy',
      titleIds: [ids.a],
    });
  });

  it('deletes a collection (titles untouched) and audits create/update/delete', async () => {
    const col = (await create({ name: 'Temp', titleIds: [ids.a] })).json<AdminCollectionDetail>();
    await req('PATCH', `/admin/collections/${col.id}`, admin.token, { sortOrder: 3 });

    // No-op patches (empty, or the current name only) are not audited.
    expect((await req('PATCH', `/admin/collections/${col.id}`, admin.token, {})).statusCode).toBe(200);
    expect((await req('PATCH', `/admin/collections/${col.id}`, admin.token, { name: 'Temp' })).json<AdminCollectionDetail>().slug).toBe('temp');
    const res = await req('DELETE', `/admin/collections/${col.id}`, admin.token);
    expect(res.json()).toEqual({ ok: true });
    expect((await req('GET', `/admin/collections/${col.id}`, admin.token)).statusCode).toBe(404);
    expect((await req('GET', `/admin/titles/${ids.a}`, admin.token)).statusCode).toBe(200);

    const actions = (await t.db.select().from(auditLog).where(eq(auditLog.targetId, col.id)).orderBy(auditLog.createdAt)).map((a) => a.action);
    expect(actions).toEqual(['admin.collection.create', 'admin.collection.update', 'admin.collection.delete']);
  });
});
