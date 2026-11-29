import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { okResponse } from '../auth/schemas.js';
import { customFieldsService } from './service.js';
import { createCustomFieldBody, customFieldDto, indexResponse, listCustomFieldsQuery, patchCustomFieldBody } from './schemas.js';

const idParam = z.object({ id: z.string().uuid() });

const customFieldRoutes: FastifyPluginAsyncZod = async (app) => {
  const svc = customFieldsService(app);
  const T = ['custom-fields'];
  const write = app.requireScope('custom_fields:write', ['admin', 'manager']);

  app.get('/custom-fields', { preHandler: app.requireAuth, schema: { tags: T, querystring: listCustomFieldsQuery, response: { 200: z.array(customFieldDto) } } },
    async (req) => svc.list(req.query.includeArchived));

  app.get('/custom-fields/:id', { preHandler: app.requireAuth, schema: { tags: T, params: idParam, response: { 200: customFieldDto } } },
    async (req) => svc.get(req.params.id));

  app.post('/custom-fields', { preHandler: write, schema: { tags: T, body: createCustomFieldBody, response: { 201: customFieldDto } } }, async (req, reply) => {
    const row = await svc.create(req.body, req);
    reply.status(201);
    return svc.toDto(row);
  });

  app.patch('/custom-fields/:id', { preHandler: write, schema: { tags: T, params: idParam, body: patchCustomFieldBody, response: { 200: customFieldDto } } },
    async (req) => svc.patch(req.params.id, req.body, req));

  app.delete('/custom-fields/:id', { preHandler: write, schema: { tags: T, params: idParam, response: { 200: okResponse } } }, async (req) => {
    await svc.archive(req.params.id, req);
    return { ok: true as const };
  });

  app.post('/custom-fields/:id/index', { preHandler: app.requireUser(['admin']), schema: { tags: T, params: idParam, response: { 200: indexResponse } } }, async (req) => {
    const indexName = await svc.createIndex(req.params.id, req);
    return { ok: true as const, indexName };
  });
};
export default customFieldRoutes;
