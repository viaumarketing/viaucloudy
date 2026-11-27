import { sql } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { HealthStatus, LegalInfo, SystemInfo } from '@viaucloudy/contracts';
import { APP_VERSION } from '../../app';
import { users } from '../../db/schema';

const DB_CHECK_TIMEOUT_MS = 3_000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

const orNull = (value: string): string | null => (value.trim() === '' ? null : value);

/**
 * `system` module — liveness (`GET /health`, used by the Docker HEALTHCHECK), the public bootstrap info
 * every client loads at start-up (`GET /system/info`) and the operator's legal texts (`GET /system/legal`).
 */
const systemModule: FastifyPluginAsyncZod = async (app) => {
  app.get('/health', { schema: { response: { 200: HealthStatus, 503: HealthStatus } } }, async (request, reply) => {
    let database: 'ok' | 'error' = 'ok';
    try {
      await withTimeout(app.db.execute(sql`select 1`), DB_CHECK_TIMEOUT_MS);
    } catch (err) {
      database = 'error';
      request.log.warn({ err }, 'health check: database unreachable');
    }
    reply.header('cache-control', 'no-store');
    const body = {
      status: database === 'ok' ? ('ok' as const) : ('degraded' as const),
      version: APP_VERSION,
      uptimeSeconds: Math.floor(process.uptime()),
      database,
    };
    return reply.code(database === 'ok' ? 200 : 503).send(body);
  });

  app.get('/system/info', { schema: { response: { 200: SystemInfo } } }, async (request) => {
    const settings = app.services.settings;
    const [anyUser, s] = await Promise.all([
      app.db.select({ id: users.id }).from(users).limit(1),
      settings.getMany([
        'server.name',
        'registration.open',
        'billing.stripeSecretKey',
        'billing.stripePublishableKey',
        'billing.currency',
        'metadata.tmdbApiKey',
        'metadata.tvdbApiKey',
      ] as const),
    ]);
    let metadata: { tmdb: boolean; tvdb: boolean };
    try {
      metadata = await app.services.metadata.status();
    } catch (err) {
      // Fall back to "credentials present" so a metadata hiccup never breaks client start-up.
      request.log.warn({ err }, 'metadata status unavailable');
      metadata = { tmdb: s['metadata.tmdbApiKey'] !== '', tvdb: s['metadata.tvdbApiKey'] !== '' };
    }
    const setupRequired = anyUser.length === 0;
    const publicUrl = app.config.publicUrl;
    return {
      name: s['server.name'],
      version: APP_VERSION,
      setupRequired,
      // The very first account can always be created (it becomes the owner).
      registrationOpen: setupRequired || s['registration.open'],
      billing: {
        enabled: s['billing.stripeSecretKey'] !== '',
        publishableKey: s['billing.stripePublishableKey'] || null,
        currency: s['billing.currency'],
      },
      metadata: { tmdb: metadata.tmdb, tvdb: metadata.tvdb },
      publicUrl,
      activationUrl: `${publicUrl}/activate`,
    };
  });

  app.get('/system/legal', { schema: { response: { 200: LegalInfo } } }, async () => {
    const s = await app.services.settings.getMany([
      'legal.operatorName',
      'legal.contactEmail',
      'legal.termsMarkdown',
      'legal.termsUrl',
      'legal.privacyMarkdown',
      'legal.privacyUrl',
    ] as const);
    return {
      operatorName: orNull(s['legal.operatorName']),
      contactEmail: orNull(s['legal.contactEmail']),
      terms: { markdown: orNull(s['legal.termsMarkdown']), url: orNull(s['legal.termsUrl']) },
      privacy: { markdown: orNull(s['legal.privacyMarkdown']), url: orNull(s['legal.privacyUrl']) },
    };
  });
};

export default systemModule;
