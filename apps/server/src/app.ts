import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import Fastify, { type FastifyServerOptions } from 'fastify';
import { jsonSchemaTransform, serializerCompiler, validatorCompiler, type ZodTypeProvider } from 'fastify-type-provider-zod';
import { fastifyTrustProxy, loadConfig, type AppConfig } from './config';
import { createDb, type DbHandle } from './db/client';
import { AppLogController, serializeRequest } from './lib/request-log';
import adminModule from './modules/admin';
import authModule from './modules/auth';
import billingModule from './modules/billing';
import catalogModule from './modules/catalog';
import devicesModule from './modules/devices';
import libraryModule from './modules/library';
import markersModule from './modules/markers';
import metadataModule from './modules/metadata';
import playbackModule from './modules/playback';
import profilesModule from './modules/profiles';
import systemModule from './modules/system';
import authPlugin from './plugins/auth';
import errorsPlugin from './plugins/errors';
import securityHeaders from './plugins/security-headers';
import { createCoreServices, type Services } from './services';
import { InlineJobQueue, PgBossJobQueue, type JobQueue } from './services/jobs';

export const API_PREFIX = '/api/v1';
export const APP_VERSION = process.env.APP_VERSION?.trim() || '0.1.0';

export interface BuildAppOptions {
  config?: AppConfig;
  /** Inject a DB handle (tests share one pool). When omitted a pool is created and closed with the app. */
  db?: DbHandle;
  /** 'inline' runs jobs in-process (tests). Defaults to pg-boss when JOBS_ENABLED, else inline. */
  jobs?: JobQueue | 'inline';
  logger?: FastifyServerOptions['logger'];
}

export async function buildApp(opts: BuildAppOptions = {}) {
  const config = opts.config ?? loadConfig();
  const baseLogger: FastifyServerOptions['logger'] =
    opts.logger ??
    (config.env === 'development'
      ? { level: config.logLevel, transport: { target: 'pino-pretty', options: { translateTime: 'HH:MM:ss', ignore: 'pid,hostname' } } }
      : { level: config.logLevel });
  // Logged URLs never contain stream tokens or other credentials (see lib/request-log.ts).
  const logger =
    typeof baseLogger === 'object' && baseLogger !== null
      ? { ...baseLogger, serializers: { req: serializeRequest, ...baseLogger.serializers } }
      : baseLogger;

  const app = Fastify({
    logger,
    logController: new AppLogController(API_PREFIX),
    trustProxy: fastifyTrustProxy(config.trustProxy),
    bodyLimit: 5 * 1024 * 1024,
    routerOptions: { ignoreTrailingSlash: true },
  }).withTypeProvider<ZodTypeProvider>();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  const dbHandle = opts.db ?? createDb(config.databaseUrl);
  const jobs: JobQueue =
    opts.jobs === 'inline'
      ? new InlineJobQueue(app.log)
      : (opts.jobs ?? (config.jobsEnabled ? new PgBossJobQueue(config.databaseUrl, app.log) : new InlineJobQueue(app.log)));

  const core = createCoreServices({ config, db: dbHandle.db, jobs, log: app.log });
  // metadata / library / playback are attached by their modules during registration below.
  app.decorate('config', config);
  app.decorate('db', dbHandle.db);
  app.decorate('services', core as Services);

  await app.register(errorsPlugin);
  await app.register(securityHeaders);
  await app.register(cookie);
  await app.register(cors, {
    origin: config.corsOrigins.length ? config.corsOrigins : false,
    credentials: true,
    // Cross-origin clients (the Tizen / webOS apps run from file://, Origin: null) also use PUT / PATCH / DELETE
    // (My List, ratings, profile settings); @fastify/cors only allows GET, HEAD and POST by default.
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'],
    // `Retry-After` (on 429 rate limits) is not a CORS-safelisted response header: without this a cross-origin client
    // (the Samsung / LG apps) cannot read how long to wait.
    exposedHeaders: ['retry-after'],
  });
  await app.register(rateLimit, { global: false });
  // The OpenAPI reference (/api/docs, /api/docs/json) is public by default; API_DOCS=false leaves both routes out
  // (they answer 404 like any unknown route) and skips building the spec.
  if (config.apiDocs) {
    await app.register(swagger, {
      openapi: {
        info: { title: 'ViauCloudy API', version: APP_VERSION, description: 'Media server, catalog, playback and billing API' },
        components: { securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } } },
      },
      transform: jsonSchemaTransform,
    });
    await app.register(swaggerUi, { routePrefix: '/api/docs' });
  }
  await app.register(authPlugin);

  await app.register(
    async (api) => {
      // Order matters: metadata before library (scanner uses app.services.metadata).
      await api.register(systemModule);
      await api.register(authModule);
      await api.register(profilesModule);
      await api.register(devicesModule);
      await api.register(billingModule);
      await api.register(metadataModule);
      await api.register(libraryModule);
      await api.register(markersModule);
      await api.register(catalogModule);
      await api.register(playbackModule);
      await api.register(adminModule);
    },
    { prefix: API_PREFIX },
  );

  app.addHook('onClose', async () => {
    await jobs.stop();
    if (!opts.db) await dbHandle.close();
  });

  return app;
}

export type App = Awaited<ReturnType<typeof buildApp>>;
