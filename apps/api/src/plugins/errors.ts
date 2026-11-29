import fp from 'fastify-plugin';
import type { FastifyInstance } from 'fastify';
import { hasZodFastifySchemaValidationErrors, isResponseSerializationError } from 'fastify-type-provider-zod';
import { AppError } from '../lib/errors.js';

/** RFC 7807 problem+json error responses. */
export default fp(async (app: FastifyInstance) => {
  app.setErrorHandler((err, req, reply) => {
    const requestId = req.id;
    if (err instanceof AppError) {
      return reply.status(err.status).type('application/problem+json').send({
        type: `https://aoe.crm/errors/${err.code}`, title: err.code, status: err.status, detail: err.message, details: err.details, requestId,
      });
    }
    if (hasZodFastifySchemaValidationErrors(err)) {
      return reply.status(400).type('application/problem+json').send({
        type: 'https://aoe.crm/errors/validation', title: 'validation_error', status: 400, detail: 'Request validation failed',
        errors: err.validation.map(v => ({ path: v.instancePath || (v.params as { issue?: { path?: (string|number)[] } } | undefined)?.issue?.path?.join('.') || '', message: v.message })), requestId,
      });
    }
    if (isResponseSerializationError(err)) {
      req.log.error({ err }, 'response serialization failed');
      return reply.status(500).type('application/problem+json').send({ type: 'https://aoe.crm/errors/internal', title: 'internal_error', status: 500, detail: 'Response serialization failed', requestId });
    }
    const status = (err as { statusCode?: number }).statusCode ?? 500;
    if (status >= 500) req.log.error({ err }, 'unhandled error');
    return reply.status(status).type('application/problem+json').send({
      type: 'https://aoe.crm/errors/internal', title: status >= 500 ? 'internal_error' : (err as { code?: string }).code ?? 'error',
      status, detail: status >= 500 && app.config?.NODE_ENV === 'production' ? 'Internal error' : (err as Error).message, requestId,
    });
  });
  app.setNotFoundHandler((req, reply) => reply.status(404).type('application/problem+json').send({
    type: 'https://aoe.crm/errors/not_found', title: 'not_found', status: 404, detail: `Route ${req.method} ${req.url} not found`, requestId: req.id,
  }));
}, { name: 'errors' });
