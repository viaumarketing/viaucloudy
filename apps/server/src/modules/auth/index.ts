import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import deviceCodeRoutes from './device-code';
import passwordRoutes from './password';
import accountRoutes from './routes';

/**
 * `auth` module — accounts, sessions (rotating refresh tokens with reuse detection, web cookie mode), profile
 * selection, password reset/change and TV sign-in by code. Mounted under /api/v1; see docs/API.md (auth).
 */
const authModule: FastifyPluginAsyncZod = async (app) => {
  await app.register(accountRoutes);
  await app.register(passwordRoutes);
  await app.register(deviceCodeRoutes);
};

export default authModule;
