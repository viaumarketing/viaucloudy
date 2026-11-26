import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  AdminPlan,
  AdminPlanList,
  CreatePlanRequest,
  GrantSubscriptionQuery,
  GrantSubscriptionRequest,
  Id,
  OkResponse,
  SubscriptionSummary,
  UpdatePlanRequest,
} from '@viaucloudy/contracts';
import { errors } from '../../lib/errors';
import { actorOf, type BillingRouteOptions } from './routes';

const IdParams = z.object({ id: Id });
const secured = [{ bearerAuth: [] }];

/** Admin billing routes: plan management and manual subscription grants (role admin/owner). */
export const billingAdminRoutes: FastifyPluginAsyncZod<BillingRouteOptions> = async (app, { service }) => {
  const onRequest = [app.authenticate, app.requireAdmin];

  app.get(
    '/admin/plans',
    {
      onRequest,
      schema: { tags: ['admin', 'billing'], summary: 'All plans incl. inactive', security: secured, response: { 200: AdminPlanList } },
    },
    async () => service.plans.listAll(),
  );

  app.post(
    '/admin/plans',
    {
      onRequest,
      schema: {
        tags: ['admin', 'billing'],
        summary: 'Create a plan (synced to Stripe when configured)',
        security: secured,
        body: CreatePlanRequest,
        response: { 200: AdminPlan },
      },
    },
    async (request) => service.plans.create(request.body, actorOf(request)),
  );

  app.patch(
    '/admin/plans/:id',
    {
      onRequest,
      schema: {
        tags: ['admin', 'billing'],
        summary: 'Update a plan (price changes create a new Stripe Price)',
        security: secured,
        params: IdParams,
        body: UpdatePlanRequest,
        response: { 200: AdminPlan },
      },
    },
    async (request) => service.plans.update(request.params.id, request.body, actorOf(request)),
  );

  app.delete(
    '/admin/plans/:id',
    {
      onRequest,
      schema: {
        tags: ['admin', 'billing'],
        summary: 'Delete a plan without subscribers (409 otherwise — deactivate instead)',
        security: secured,
        params: IdParams,
        response: { 200: OkResponse },
      },
    },
    async (request) => {
      await service.plans.remove(request.params.id, actorOf(request));
      return { ok: true as const };
    },
  );

  app.post(
    '/admin/users/:id/subscription',
    {
      onRequest,
      schema: {
        tags: ['admin', 'billing'],
        summary: 'Grant or replace a manual subscription',
        security: secured,
        params: IdParams,
        querystring: GrantSubscriptionQuery,
        body: GrantSubscriptionRequest,
        response: { 200: SubscriptionSummary },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      const force = request.query.force === 'true' || request.query.force === '1';
      return service.grantManualSubscription({
        userId: request.params.id,
        planId: request.body.planId,
        currentPeriodEnd: request.body.currentPeriodEnd ? new Date(request.body.currentPeriodEnd) : null,
        note: request.body.note ?? null,
        actorUserId: actor.userId,
        force,
        ip: actor.ip,
      });
    },
  );

  app.delete(
    '/admin/users/:id/subscription',
    {
      onRequest,
      schema: {
        tags: ['admin', 'billing'],
        summary: 'Revoke manual subscriptions / cancel Stripe subscriptions immediately',
        security: secured,
        params: IdParams,
        response: { 200: OkResponse },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      const ended = await service.revokeSubscriptions(request.params.id, { actorUserId: actor.userId, ip: actor.ip });
      if (ended === 0) throw errors.notFound('Active subscription');
      return { ok: true as const };
    },
  );
};
