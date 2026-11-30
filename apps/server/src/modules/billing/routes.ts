import type { FastifyRequest } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import {
  BillingInvoiceList,
  BillingRedirect,
  ChangePlanRequest,
  CheckoutRequest,
  CurrentSubscription,
  InvoicesQuery,
  PlanList,
  SubscriptionSummary,
} from '@viaucloudy/contracts';
import { errors } from '../../lib/errors';
import { isRestrictedSession, restrictedProfileForbidden } from '../profiles/service';
import type { Actor } from './plans';
import type { BillingModuleService } from './service';

export interface BillingRouteOptions {
  service: BillingModuleService;
}

/** request.auth is guaranteed by the `authenticate` hook; this keeps handlers free of non-null assertions. */
export function actorOf(request: FastifyRequest): Actor & { userId: string } {
  if (!request.auth) throw errors.unauthorized();
  return { userId: request.auth.userId, ip: request.ip };
}

const secured = [{ bearerAuth: [] }];

/** Pricing page + account billing routes (`/plans`, `/billing/*` except the webhook). */
export const billingRoutes: FastifyPluginAsyncZod<BillingRouteOptions> = async (app, { service }) => {
  /** Restricted (kids / teen) profile sessions may see the subscription but never buy, change, cancel or manage it. */
  const notOnRestrictedProfile = async (request: FastifyRequest) => {
    if (!request.auth) throw errors.unauthorized();
    if (await isRestrictedSession(app.db, request.auth)) throw restrictedProfileForbidden('Managing the subscription');
  };
  /** Account auth for billing mutations. */
  const manage = [app.authenticate, notOnRestrictedProfile];

  app.get(
    '/plans',
    {
      schema: { tags: ['billing'], summary: 'Purchasable plans (pricing page)', response: { 200: PlanList } },
    },
    async () => service.plans.listActive(),
  );

  app.get(
    '/billing/subscription',
    {
      onRequest: [app.authenticate],
      schema: { tags: ['billing'], summary: 'Current subscription', security: secured, response: { 200: CurrentSubscription } },
    },
    async (request) => service.getSummary(actorOf(request).userId),
  );

  app.post(
    '/billing/checkout',
    {
      onRequest: manage,
      schema: {
        tags: ['billing'],
        summary: 'Start a subscription (Stripe Checkout URL, or immediate activation for free plans)',
        security: secured,
        body: CheckoutRequest,
        response: { 200: BillingRedirect },
      },
    },
    async (request) => service.checkout(actorOf(request).userId, request.body.planId),
  );

  app.post(
    '/billing/change-plan',
    {
      onRequest: manage,
      schema: { tags: ['billing'], summary: 'Switch plan', security: secured, body: ChangePlanRequest, response: { 200: SubscriptionSummary } },
    },
    async (request) => {
      const actor = actorOf(request);
      return service.changePlan(actor.userId, request.body.planId, actor);
    },
  );

  app.post(
    '/billing/cancel',
    {
      onRequest: manage,
      schema: { tags: ['billing'], summary: 'Cancel at period end', security: secured, response: { 200: SubscriptionSummary } },
    },
    async (request) => {
      const actor = actorOf(request);
      return service.cancel(actor.userId, actor);
    },
  );

  app.post(
    '/billing/resume',
    {
      onRequest: manage,
      schema: { tags: ['billing'], summary: 'Undo a pending cancellation', security: secured, response: { 200: SubscriptionSummary } },
    },
    async (request) => {
      const actor = actorOf(request);
      return service.resume(actor.userId, actor);
    },
  );

  app.post(
    '/billing/portal',
    {
      onRequest: manage,
      schema: { tags: ['billing'], summary: 'Stripe Billing Portal URL', security: secured, response: { 200: BillingRedirect } },
    },
    async (request) => service.portal(actorOf(request).userId),
  );

  app.get(
    '/billing/invoices',
    {
      onRequest: [app.authenticate],
      schema: {
        tags: ['billing'],
        summary: 'Billing history (newest first)',
        security: secured,
        querystring: InvoicesQuery,
        response: { 200: BillingInvoiceList },
      },
    },
    async (request) => service.invoices(actorOf(request).userId, request.query.limit),
  );
};
