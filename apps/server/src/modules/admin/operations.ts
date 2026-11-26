import { and, desc, eq, like, or, sql, type SQL } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { z } from 'zod';
import {
  AdminActiveSessionList,
  AdminAuditPage,
  AdminAuditQuery,
  AdminIdParams,
  AdminJobQueueList,
  OkResponse,
  type AdminJobQueue,
} from '@viaucloudy/contracts';
import type { Db } from '../../db/client';
import { auditLog, playbackSessions, users } from '../../db/schema';
import { errors } from '../../lib/errors';
import { PgBossJobQueue } from '../../services/jobs';
import { afterCursor, cursorOrderBy, cursorValues, decodeCursor, pageOf, type CursorOrder } from './cursor';
import { actorOf, ADMIN_TAGS, escapeLike, parseAuditMeta, SECURED } from './shared';

/** Schema PgBossJobQueue creates its tables in (see services/jobs.ts). */
export const PGBOSS_SCHEMA = 'pgboss';

const AUDIT_ORDER: CursorOrder = {
  scope: 'admin-audit',
  dir: 'desc',
  keys: [
    { expr: auditLog.createdAt, cast: 'timestamptz' },
    { expr: auditLog.id, cast: 'uuid' },
  ],
};

async function listAudit(db: Db, query: z.infer<typeof AdminAuditQuery>): Promise<AdminAuditPage> {
  const filters: SQL[] = [];
  if (query.action) {
    // Exact action, or every action below a dotted prefix ("admin.user" → "admin.user.update").
    filters.push(or(eq(auditLog.action, query.action), like(auditLog.action, `${escapeLike(query.action)}.%`))!);
  }
  if (query.actorId) filters.push(eq(auditLog.actorUserId, query.actorId));
  if (query.targetType) filters.push(eq(auditLog.targetType, query.targetType));
  if (query.targetId) filters.push(eq(auditLog.targetId, query.targetId));
  const after = decodeCursor(AUDIT_ORDER, query.cursor);

  const rows = await db
    .select({
      entry: auditLog,
      actorEmail: users.email,
      actorDisplayName: users.displayName,
      cursor: cursorValues(AUDIT_ORDER),
    })
    .from(auditLog)
    .leftJoin(users, eq(users.id, auditLog.actorUserId))
    .where(and(...filters, ...(after ? [afterCursor(AUDIT_ORDER, after)] : [])))
    .orderBy(...cursorOrderBy(AUDIT_ORDER))
    .limit(query.limit + 1);
  const { rows: pageRows, nextCursor } = pageOf(AUDIT_ORDER, rows, query.limit);
  return {
    items: pageRows.map(({ entry: e, actorEmail, actorDisplayName }) => ({
      id: e.id,
      action: e.action,
      actor: e.actorUserId && actorEmail ? { id: e.actorUserId, email: actorEmail, displayName: actorDisplayName } : null,
      targetType: e.targetType,
      targetId: e.targetId,
      ip: e.ip,
      meta: parseAuditMeta(e.meta),
      createdAt: e.createdAt.toISOString(),
    })),
    nextCursor,
  };
}

interface QueueRow extends Record<string, unknown> {
  name: string;
  queued: string | number;
  active: string | number;
  failed: string | number;
  completed: string | number;
  last_completed_at: Date | string | null;
}

/**
 * Per-queue job counts straight from pg-boss v12's tables: `<schema>.queue` (one row per queue) and
 * `<schema>.job` (partitioned by queue name; completed/failed jobs stay there until their retention ends).
 * `created` + `retry` jobs are waiting (including deferred ones with a future `start_after`). pg-boss' own
 * internal queues (`__pgboss__*`) are left out.
 */
export async function pgBossQueueOverview(db: Db, schema = PGBOSS_SCHEMA): Promise<AdminJobQueue[]> {
  const s = sql.identifier(schema);
  const result = await db.execute<QueueRow>(sql`
    select q.name,
      count(j.id) filter (where j.state in ('created', 'retry')) as queued,
      count(j.id) filter (where j.state = 'active') as active,
      count(j.id) filter (where j.state = 'failed') as failed,
      count(j.id) filter (where j.state = 'completed') as completed,
      max(j.completed_on) filter (where j.state = 'completed') as last_completed_at
    from ${s}.queue q
    left join ${s}.job j on j.name = q.name
    where not starts_with(q.name, '__pgboss__')
    group by q.name
    order by q.name`);
  return result.rows.map((r) => ({
    name: r.name,
    queued: Number(r.queued),
    active: Number(r.active),
    failed: Number(r.failed),
    completed: Number(r.completed),
    lastCompletedAt: r.last_completed_at ? new Date(r.last_completed_at).toISOString() : null,
  }));
}

export const operationsRoutes: FastifyPluginAsyncZod = async (app) => {
  const onRequest = [app.authenticate, app.requireAdmin];

  app.get(
    '/admin/sessions',
    {
      onRequest,
      schema: {
        tags: ADMIN_TAGS,
        summary: 'Active playback sessions ("Now playing")',
        security: SECURED,
        response: { 200: AdminActiveSessionList },
      },
    },
    async () => app.services.playback.activeSessions(),
  );

  app.delete(
    '/admin/sessions/:id',
    {
      onRequest,
      schema: {
        tags: ADMIN_TAGS,
        summary: 'Stop a stream (the player is told to halt on its next heartbeat)',
        security: SECURED,
        params: AdminIdParams,
        response: { 200: OkResponse },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      const [session] = await app.db
        .select({ id: playbackSessions.id, userId: playbackSessions.userId, titleId: playbackSessions.titleId, endedAt: playbackSessions.endedAt })
        .from(playbackSessions)
        .where(eq(playbackSessions.id, request.params.id));
      if (!session || session.endedAt) throw errors.notFound('Playback session');
      await app.services.playback.stopSession(session.id, 'killed_by_admin');
      await app.services.audit.record({
        actorUserId: actor.userId,
        action: 'admin.session.stop',
        targetType: 'playback_session',
        targetId: session.id,
        ip: actor.ip,
        meta: { userId: session.userId, titleId: session.titleId },
      });
      return { ok: true as const };
    },
  );

  app.get(
    '/admin/audit',
    {
      onRequest,
      schema: {
        tags: ADMIN_TAGS,
        summary: 'Audit log (newest first)',
        security: SECURED,
        querystring: AdminAuditQuery,
        response: { 200: AdminAuditPage },
      },
    },
    async (request) => listAudit(app.db, request.query),
  );

  app.get(
    '/admin/jobs',
    {
      onRequest,
      schema: {
        tags: ADMIN_TAGS,
        summary: 'Background job queues (empty when jobs run in-process)',
        security: SECURED,
        response: { 200: AdminJobQueueList },
      },
    },
    async (request) => {
      if (!(app.services.jobs instanceof PgBossJobQueue)) return [];
      try {
        return await pgBossQueueOverview(app.db);
      } catch (err) {
        // pg-boss not started yet (schema missing) or an incompatible pg-boss schema: report no queues.
        request.log.warn({ err }, 'could not read pg-boss queue statistics');
        return [];
      }
    },
  );
};
