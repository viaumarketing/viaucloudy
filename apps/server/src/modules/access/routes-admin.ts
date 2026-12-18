import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  AdminInviteList,
  AdminPlan,
  AdminPlanList,
  CreatedInvite,
  CreateInviteRequest,
  CreatePlanRequest,
  GrantSubscriptionRequest,
  Id,
  OkResponse,
  SubscriptionSummary,
  UpdatePlanRequest,
} from '@vyntrix/contracts';
import { errors } from '../../lib/errors';
import { actorOf, type AccessRouteOptions } from './routes';

const IdParams = z.object({ id: Id });
const secured = [{ bearerAuth: [] }];
const tags = ['admin', 'access'];

/** Admin access routes: access levels, giving/taking access and invite links (role admin/owner). */
export const accessAdminRoutes: FastifyPluginAsyncZod<AccessRouteOptions> = async (app, { service }) => {
  const onRequest = [app.authenticate, app.requireAdmin];

  app.get(
    '/admin/plans',
    { onRequest, schema: { tags, summary: 'All access levels incl. inactive', security: secured, response: { 200: AdminPlanList } } },
    async () => service.levels.listAll(),
  );

  app.post(
    '/admin/plans',
    {
      onRequest,
      schema: { tags, summary: 'Create an access level', security: secured, body: CreatePlanRequest, response: { 200: AdminPlan } },
    },
    async (request) => service.levels.create(request.body, actorOf(request)),
  );

  app.patch(
    '/admin/plans/:id',
    {
      onRequest,
      schema: {
        tags,
        summary: 'Update an access level',
        security: secured,
        params: IdParams,
        body: UpdatePlanRequest,
        response: { 200: AdminPlan },
      },
    },
    async (request) => service.levels.update(request.params.id, request.body, actorOf(request)),
  );

  app.delete(
    '/admin/plans/:id',
    {
      onRequest,
      schema: {
        tags,
        summary: 'Delete an access level no account ever had (409 otherwise — deactivate it instead)',
        security: secured,
        params: IdParams,
        response: { 200: OkResponse },
      },
    },
    async (request) => {
      await service.levels.remove(request.params.id, actorOf(request));
      return { ok: true as const };
    },
  );

  app.post(
    '/admin/users/:id/subscription',
    {
      onRequest,
      schema: {
        tags,
        summary: 'Give an account an access level (replaces the access it has)',
        security: secured,
        params: IdParams,
        body: GrantSubscriptionRequest,
        response: { 200: SubscriptionSummary },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      return service.grantManualSubscription({
        userId: request.params.id,
        planId: request.body.planId,
        currentPeriodEnd: request.body.currentPeriodEnd ? new Date(request.body.currentPeriodEnd) : null,
        note: request.body.note ?? null,
        actorUserId: actor.userId,
        ip: actor.ip,
      });
    },
  );

  app.delete(
    '/admin/users/:id/subscription',
    {
      onRequest,
      schema: {
        tags,
        summary: 'Take away an account’s access now',
        security: secured,
        params: IdParams,
        response: { 200: OkResponse },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      const ended = await service.revokeSubscriptions(request.params.id, { actorUserId: actor.userId, ip: actor.ip });
      if (ended === 0) throw errors.notFound('Access');
      return { ok: true as const };
    },
  );

  app.get(
    '/admin/invites',
    { onRequest, schema: { tags, summary: 'Invite links, newest first', security: secured, response: { 200: AdminInviteList } } },
    async () => service.invites.list(),
  );

  app.post(
    '/admin/invites',
    {
      onRequest,
      schema: {
        tags,
        summary: 'Make an invite link (the link is returned only now)',
        security: secured,
        body: CreateInviteRequest,
        response: { 200: CreatedInvite },
      },
    },
    async (request) => service.invites.create(request.body, actorOf(request)),
  );

  app.delete(
    '/admin/invites/:id',
    {
      onRequest,
      schema: {
        tags,
        summary: 'Stop an invite link from working (accounts that joined keep their access)',
        security: secured,
        params: IdParams,
        response: { 200: OkResponse },
      },
    },
    async (request) => {
      await service.invites.revoke(request.params.id, actorOf(request));
      return { ok: true as const };
    },
  );
};
