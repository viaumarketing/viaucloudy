import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';

/**
 * `system` module — routes are mounted under /api/v1. See docs/API.md for the endpoint contract.
 * TODO: implemented by the system module owner.
 */
const systemModule: FastifyPluginAsyncZod = async (_app) => {};

export default systemModule;
