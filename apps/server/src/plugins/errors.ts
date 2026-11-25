import type { FastifyError, FastifyInstance } from 'fastify';
import fp from 'fastify-plugin';
import { hasZodFastifySchemaValidationErrors, isResponseSerializationError } from 'fastify-type-provider-zod';
import { ZodError } from 'zod';
import { ErrorCodes } from '@viaucloudy/contracts';
import { AppError } from '../lib/errors';

/** Renders every error as `{ error: { code, message, details? } }`. */
export default fp(
  async function errorsPlugin(app: FastifyInstance) {
    app.setNotFoundHandler((request, reply) => {
      reply.status(404).send({ error: { code: ErrorCodes.notFound, message: `Route ${request.method} ${request.url} not found` } });
    });

    app.setErrorHandler((err: FastifyError | AppError | ZodError | Error, request, reply) => {
      if (err instanceof AppError) {
        if (err.statusCode >= 500) request.log.error({ err }, err.message);
        return reply
          .status(err.statusCode)
          .send({ error: { code: err.code, message: err.message, ...(err.details !== undefined ? { details: err.details } : {}) } });
      }
      if (hasZodFastifySchemaValidationErrors(err)) {
        return reply.status(400).send({
          error: { code: ErrorCodes.validationFailed, message: 'Request validation failed', details: err.validation },
        });
      }
      if (err instanceof ZodError) {
        return reply
          .status(400)
          .send({ error: { code: ErrorCodes.validationFailed, message: 'Validation failed', details: err.issues } });
      }
      if (isResponseSerializationError(err)) {
        request.log.error({ err, issues: err.cause?.issues }, 'response serialization error');
        return reply.status(500).send({ error: { code: ErrorCodes.internal, message: 'Response serialization failed' } });
      }
      const fe = err as FastifyError;
      const status = fe.statusCode && fe.statusCode >= 400 ? fe.statusCode : 500;
      if (status === 429) {
        return reply.status(429).send({ error: { code: ErrorCodes.rateLimited, message: 'Too many requests, slow down' } });
      }
      if (status >= 500) {
        request.log.error({ err }, 'unhandled error');
        return reply.status(status).send({ error: { code: ErrorCodes.internal, message: 'Internal server error' } });
      }
      return reply.status(status).send({ error: { code: fe.code?.toLowerCase() ?? 'error', message: fe.message } });
    });
  },
  { name: 'errors' },
);
