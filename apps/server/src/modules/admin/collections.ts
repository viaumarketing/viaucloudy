import { and, asc, eq, inArray, like, ne, or, sql } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import {
  AdminCollection,
  AdminCollectionDetail,
  AdminCollectionList,
  AdminCollectionListQuery,
  AdminCreateCollectionRequest,
  AdminIdParams,
  AdminUpdateCollectionRequest,
  OkResponse,
} from '@viaucloudy/contracts';
import type { Db, DbOrTx } from '../../db/client';
import { collectionItems, collections, titles } from '../../db/schema';
import { errors } from '../../lib/errors';
import { isUniqueViolation } from '../auth/util';
import { slugify } from '../metadata/model';
import { actorOf, ADMIN_TAGS, isForeignKeyViolation, qualified, SECURED } from './shared';

type CollectionRow = typeof collections.$inferSelect;

const SLUG_MAX = 80;
/** Concurrent creates of the same name race for the slug; retry with the next free suffix. */
const SLUG_ATTEMPTS = 5;

const titleCountSql = sql<number>`(select count(*) from ${collectionItems} ci where ci.collection_id = ${qualified(collections.id)})`.mapWith(
  Number,
);

function toAdminCollection(c: CollectionRow, titleCount: number): AdminCollection {
  return {
    id: c.id,
    name: c.name,
    slug: c.slug,
    description: c.description,
    kind: c.kind,
    showOnHome: c.showOnHome,
    sortOrder: c.sortOrder,
    titleCount,
    poster: c.posterKey,
    backdrop: c.backdropKey,
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
  };
}

async function loadCollection(db: DbOrTx, id: string): Promise<AdminCollectionDetail> {
  const [[row], items] = await Promise.all([
    db.select().from(collections).where(eq(collections.id, id)),
    db
      .select({
        id: titles.id,
        type: titles.type,
        title: titles.title,
        year: titles.year,
        poster: titles.posterKey,
        isHidden: titles.isHidden,
      })
      .from(collectionItems)
      .innerJoin(titles, eq(titles.id, collectionItems.titleId))
      .where(eq(collectionItems.collectionId, id))
      .orderBy(asc(collectionItems.sortOrder), asc(titles.sortTitle)),
  ]);
  if (!row) throw errors.notFound('Collection');
  return { ...toAdminCollection(row, items.length), titleIds: items.map((i) => i.id), titles: items };
}

/** De-duplicates (keeping the first position) and checks that every title exists. */
async function resolveTitleIds(db: DbOrTx, ids: string[]): Promise<string[]> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  const found = await db.select({ id: titles.id }).from(titles).where(inArray(titles.id, unique));
  const known = new Set(found.map((r) => r.id));
  const unknown = unique.filter((id) => !known.has(id));
  if (unknown.length) throw errors.badRequest('Unknown title ids', { unknownTitleIds: unknown });
  return unique;
}

async function replaceItems(tx: DbOrTx, collectionId: string, titleIds: string[]): Promise<void> {
  await tx.delete(collectionItems).where(eq(collectionItems.collectionId, collectionId));
  if (titleIds.length === 0) return;
  try {
    await tx.insert(collectionItems).values(titleIds.map((titleId, i) => ({ collectionId, titleId, sortOrder: i })));
  } catch (err) {
    // A title was deleted (library rescan, admin) between resolveTitleIds() and this insert.
    if (isForeignKeyViolation(err)) throw errors.badRequest('Unknown title ids (a title was removed meanwhile)');
    throw err;
  }
}

/** `base`, else `base-2`, `base-3` ... — the first slug no other collection uses. */
async function freeSlug(db: DbOrTx, name: string, exceptId?: string): Promise<string> {
  const base = (slugify(name) || 'collection').slice(0, SLUG_MAX).replace(/-+$/, '') || 'collection';
  const taken = await db
    .select({ slug: collections.slug })
    .from(collections)
    // Slugs only contain [a-z0-9-], so `base-%` needs no LIKE escaping.
    .where(and(or(eq(collections.slug, base), like(collections.slug, `${base}-%`)), ...(exceptId ? [ne(collections.id, exceptId)] : [])));
  const used = new Set(taken.map((r) => r.slug));
  if (!used.has(base)) return base;
  for (let i = 2; ; i++) if (!used.has(`${base}-${i}`)) return `${base}-${i}`;
}

/** Runs `write(slug)` with a free slug, retrying when a concurrent request claimed the same one. */
async function withFreeSlug<T>(db: Db, name: string, exceptId: string | undefined, write: (slug: string) => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const slug = await freeSlug(db, name, exceptId);
    try {
      return await write(slug);
    } catch (err) {
      if (!isUniqueViolation(err) || attempt >= SLUG_ATTEMPTS) throw err;
    }
  }
}

export const collectionRoutes: FastifyPluginAsyncZod = async (app) => {
  const onRequest = [app.authenticate, app.requireAdmin];

  app.get(
    '/admin/collections',
    {
      onRequest,
      schema: {
        tags: ADMIN_TAGS,
        summary: 'Curated and provider collections',
        security: SECURED,
        querystring: AdminCollectionListQuery,
        response: { 200: AdminCollectionList },
      },
    },
    async (request) => {
      const rows = await app.db
        .select({ c: collections, titleCount: titleCountSql })
        .from(collections)
        .where(request.query.kind ? eq(collections.kind, request.query.kind) : undefined)
        .orderBy(asc(collections.sortOrder), asc(collections.name), asc(collections.id));
      return rows.map((r) => toAdminCollection(r.c, r.titleCount));
    },
  );

  app.get(
    '/admin/collections/:id',
    {
      onRequest,
      schema: {
        tags: ADMIN_TAGS,
        summary: 'Collection with its titles in order',
        security: SECURED,
        params: AdminIdParams,
        response: { 200: AdminCollectionDetail },
      },
    },
    async (request) => loadCollection(app.db, request.params.id),
  );

  app.post(
    '/admin/collections',
    {
      onRequest,
      schema: {
        tags: ADMIN_TAGS,
        summary: 'Create a curated collection (home-page row when showOnHome)',
        security: SECURED,
        body: AdminCreateCollectionRequest,
        response: { 200: AdminCollectionDetail },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      const body = request.body;
      const titleIds = await resolveTitleIds(app.db, body.titleIds);
      const id = await withFreeSlug(app.db, body.name, undefined, (slug) =>
        app.db.transaction(async (tx) => {
          const [row] = await tx
            .insert(collections)
            .values({
              name: body.name,
              slug,
              description: body.description?.trim() || null,
              kind: 'manual',
              showOnHome: body.showOnHome,
              sortOrder: body.sortOrder,
            })
            .returning({ id: collections.id });
          await replaceItems(tx, row!.id, titleIds);
          return row!.id;
        }),
      );
      await app.services.audit.record({
        actorUserId: actor.userId,
        action: 'admin.collection.create',
        targetType: 'collection',
        targetId: id,
        ip: actor.ip,
        meta: { name: body.name, titles: titleIds.length, showOnHome: body.showOnHome },
      });
      return loadCollection(app.db, id);
    },
  );

  app.patch(
    '/admin/collections/:id',
    {
      onRequest,
      schema: {
        tags: ADMIN_TAGS,
        summary: 'Update a collection (titleIds replaces the items in order)',
        security: SECURED,
        params: AdminIdParams,
        body: AdminUpdateCollectionRequest,
        response: { 200: AdminCollectionDetail },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      const { id } = request.params;
      const body = request.body;
      const current = await app.db.query.collections.findFirst({ where: eq(collections.id, id), columns: { id: true, name: true } });
      if (!current) throw errors.notFound('Collection');
      const titleIds = body.titleIds !== undefined ? await resolveTitleIds(app.db, body.titleIds) : undefined;

      const patch: Partial<typeof collections.$inferInsert> = {};
      if (body.description !== undefined) patch.description = body.description?.trim() || null;
      if (body.showOnHome !== undefined) patch.showOnHome = body.showOnHome;
      if (body.sortOrder !== undefined) patch.sortOrder = body.sortOrder;
      const renamed = body.name !== undefined && body.name !== current.name;
      // Nothing to change (e.g. a form saved untouched): no write, no audit entry.
      if (!renamed && Object.keys(patch).length === 0 && titleIds === undefined) return loadCollection(app.db, id);

      const write = (slug: string | null) =>
        app.db.transaction(async (tx) => {
          const set = slug ? { ...patch, name: body.name!, slug } : patch;
          if (Object.keys(set).length || titleIds !== undefined) {
            await tx
              .update(collections)
              .set({ ...set, updatedAt: new Date() })
              .where(eq(collections.id, id));
          }
          if (titleIds !== undefined) await replaceItems(tx, id, titleIds);
        });
      // Renaming regenerates the slug (unique among the other collections).
      if (renamed) await withFreeSlug(app.db, body.name!, id, write);
      else await write(null);
      await app.services.audit.record({
        actorUserId: actor.userId,
        action: 'admin.collection.update',
        targetType: 'collection',
        targetId: id,
        ip: actor.ip,
        meta: { fields: Object.keys(body), ...(titleIds ? { titles: titleIds.length } : {}) },
      });
      return loadCollection(app.db, id);
    },
  );

  app.delete(
    '/admin/collections/:id',
    {
      onRequest,
      schema: {
        tags: ADMIN_TAGS,
        summary: 'Delete a collection (titles are untouched)',
        security: SECURED,
        params: AdminIdParams,
        response: { 200: OkResponse },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      const [row] = await app.db
        .delete(collections)
        .where(eq(collections.id, request.params.id))
        .returning({ id: collections.id, name: collections.name });
      if (!row) throw errors.notFound('Collection');
      await app.services.audit.record({
        actorUserId: actor.userId,
        action: 'admin.collection.delete',
        targetType: 'collection',
        targetId: row.id,
        ip: actor.ip,
        meta: { name: row.name },
      });
      return { ok: true as const };
    },
  );
};
