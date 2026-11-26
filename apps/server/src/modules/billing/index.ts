import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { billingRoutes } from './routes';
import { billingAdminRoutes } from './routes-admin';
import { webhookRoutes } from './routes-webhook';
import { BILLING_JOBS, BillingModuleService } from './service';

/**
 * `billing` module — plans/pricing, Stripe Checkout + Billing Portal, subscription lifecycle (webhooks),
 * manual grants and admin plan management. Routes are mounted under /api/v1 (see docs/API.md).
 * Exposes `app.services.billing` (BillingService) for other modules.
 */
const billingModule: FastifyPluginAsyncZod = async (app) => {
  const log = app.log.child({ module: 'billing' });
  const service = new BillingModuleService(app.services, log);
  app.services.billing = service;

  // First start: give the storefront something to sell. Never fatal (e.g. a replica racing on the insert).
  try {
    const created = await service.plans.ensureDefaults();
    if (created) log.info({ created }, 'seeded default subscription plans');
  } catch (err) {
    log.error({ err }, 'could not seed default plans');
  }

  await app.services.jobs.register(BILLING_JOBS.expireGrants, async () => {
    await service.expireGrants();
  });
  await app.services.jobs.schedule(BILLING_JOBS.expireGrants, '7 * * * *');
  await app.services.jobs.register(BILLING_JOBS.reconcile, async () => {
    await service.reconcileStripe();
  });
  await app.services.jobs.schedule(BILLING_JOBS.reconcile, '23 */6 * * *');

  await app.register(billingRoutes, { service });
  await app.register(webhookRoutes, { service });
  await app.register(billingAdminRoutes, { service });
};

export default billingModule;
export { BillingModuleService } from './service';
