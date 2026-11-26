import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { WebhookAck } from '@viaucloudy/contracts';
import { errors } from '../../lib/errors';
import type { BillingRouteOptions } from './routes';

/**
 * POST /billing/webhook — Stripe events. Registered as its own encapsulated plugin: the JSON parser below is
 * replaced with a raw-Buffer parser for THIS plugin only, because Stripe signs the exact request bytes and
 * every other route must keep normal JSON parsing.
 */
export const webhookRoutes: FastifyPluginAsyncZod<BillingRouteOptions> = async (app, { service }) => {
  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_request, body, done) => done(null, body));

  app.post(
    '/billing/webhook',
    {
      bodyLimit: 1024 * 1024,
      schema: {
        tags: ['billing'],
        summary: 'Stripe webhook endpoint (signature-verified, idempotent)',
        response: { 200: WebhookAck },
      },
    },
    async (request) => {
      if (!Buffer.isBuffer(request.body)) throw errors.badRequest('Expected a JSON request body');
      const signature = request.headers['stripe-signature'];
      return service.handleWebhook(request.body, typeof signature === 'string' ? signature : undefined);
    },
  );
};
