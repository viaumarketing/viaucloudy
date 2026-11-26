import { and, desc, eq, exists, isNull, sql } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { DeviceList, DeviceParams, OkResponse, Platform } from '@viaucloudy/contracts';
import { devices, sessions } from '../../db/schema';
import { errors } from '../../lib/errors';
import { revokeSessions } from '../auth/sessions';

/**
 * `devices` module — "Manage devices": list signed-in devices, sign one out, sign out everywhere else.
 * A device is listed while it is not revoked and still has a live (unrevoked, unexpired) session.
 */
const devicesModule: FastifyPluginAsyncZod = async (app) => {
  app.get('/devices', { schema: { response: { 200: DeviceList } }, onRequest: [app.authenticate] }, async (request) => {
    const auth = request.auth!;
    const liveSession = app.db
      .select({ one: sql`1` })
      .from(sessions)
      .where(and(eq(sessions.deviceId, devices.id), isNull(sessions.revokedAt), sql`${sessions.expiresAt} > now()`));
    const rows = await app.db
      .select()
      .from(devices)
      .where(and(eq(devices.userId, auth.userId), isNull(devices.revokedAt), exists(liveSession)))
      .orderBy(desc(devices.lastSeenAt), desc(devices.createdAt));

    const list = rows.map((d) => {
      const platform = Platform.safeParse(d.platform);
      return {
        id: d.id,
        name: d.name,
        platform: platform.success ? platform.data : ('web' as const),
        appVersion: d.appVersion,
        lastSeenAt: d.lastSeenAt.toISOString(),
        lastIp: d.lastIp,
        current: d.id === auth.deviceId,
        createdAt: d.createdAt.toISOString(),
      };
    });
    // "This device" first, then most recently active.
    return list.sort((a, b) => Number(b.current) - Number(a.current));
  });

  app.delete(
    '/devices/:id',
    { schema: { params: DeviceParams, response: { 200: OkResponse } }, onRequest: [app.authenticate] },
    async (request) => {
      const auth = request.auth!;
      const [device] = await app.db
        .select({ id: devices.id, name: devices.name, platform: devices.platform })
        .from(devices)
        .where(and(eq(devices.id, request.params.id), eq(devices.userId, auth.userId), isNull(devices.revokedAt)))
        .limit(1);
      if (!device) throw errors.notFound('Device');

      const { sessionIds } = await revokeSessions(app, { userId: auth.userId, deviceId: device.id }, 'device_revoked');
      await app.services.audit.record({
        actorUserId: auth.userId,
        action: 'device.revoke',
        targetType: 'device',
        targetId: device.id,
        ip: request.ip,
        meta: { name: device.name, platform: device.platform, sessions: sessionIds.length },
      });
      return { ok: true as const };
    },
  );

  app.post(
    '/devices/sign-out-all',
    { schema: { response: { 200: OkResponse } }, onRequest: [app.authenticate] },
    async (request) => {
      const auth = request.auth!;
      const { sessionIds, deviceIds } = await revokeSessions(
        app,
        { userId: auth.userId, exceptSessionId: auth.sessionId },
        'sign_out_all',
      );
      await app.services.audit.record({
        actorUserId: auth.userId,
        action: 'device.sign_out_all',
        targetType: 'user',
        targetId: auth.userId,
        ip: request.ip,
        meta: { sessions: sessionIds.length, devices: deviceIds.length },
      });
      return { ok: true as const };
    },
  );
};

export default devicesModule;
