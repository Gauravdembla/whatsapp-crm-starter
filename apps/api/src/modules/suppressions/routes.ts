import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { okResponse } from '../auth/schemas.js';
import { suppressionsService } from './service.js';
import {
  bulkSuppressionBody, bulkSuppressionResponse, checkSuppressionQuery, checkSuppressionResponse, createSuppressionBody,
  listSuppressionsQuery, pagedSuppressions, suppressionDto,
} from './schemas.js';

const idParam = z.object({ id: z.string().uuid() });

const suppressionRoutes: FastifyPluginAsyncZod = async (app) => {
  const svc = suppressionsService(app);
  const T = ['suppressions'];
  const read = app.requireScope('contacts:read');
  const write = app.requireScope('suppressions:write');

  app.get('/suppressions', { preHandler: read, schema: { tags: T, querystring: listSuppressionsQuery, response: { 200: pagedSuppressions } } }, async (req) => svc.list(req.query));

  app.get('/suppressions/check', { preHandler: read, schema: { tags: T, querystring: checkSuppressionQuery, response: { 200: checkSuppressionResponse } } }, async (req) => svc.check(req.query));

  app.post('/suppressions', { preHandler: write, schema: { tags: T, body: createSuppressionBody, response: { 201: suppressionDto } } }, async (req, reply) => {
    reply.status(201);
    return svc.add(req.body, req);
  });

  app.post('/suppressions/bulk', { preHandler: write, schema: { tags: T, body: bulkSuppressionBody, response: { 200: bulkSuppressionResponse } } }, async (req) => svc.bulk(req.body, req));

  app.delete('/suppressions/:id', { preHandler: write, schema: { tags: T, params: idParam, response: { 200: okResponse } } }, async (req) => {
    await svc.remove(req.params.id, req);
    return { ok: true as const };
  });
};
export default suppressionRoutes;
