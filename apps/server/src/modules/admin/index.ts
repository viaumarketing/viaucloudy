import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';

/**
 * `admin` module — routes are mounted under /api/v1. See docs/API.md for the endpoint contract.
 * TODO: implemented by the admin module owner.
 */
const adminModule: FastifyPluginAsyncZod = async (_app) => {};

export default adminModule;
