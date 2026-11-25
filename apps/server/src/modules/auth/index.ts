import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';

/**
 * `auth` module — routes are mounted under /api/v1. See docs/API.md for the endpoint contract.
 * TODO: implemented by the auth module owner.
 */
const authModule: FastifyPluginAsyncZod = async (_app) => {};

export default authModule;
