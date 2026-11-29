import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { tagsService } from './service.js';
import { createTagBody, deleteTagQuery, deleteTagResponse, patchTagBody, tagDto } from './schemas.js';

const idParam = z.object({ id: z.string().uuid() });

const tagRoutes: FastifyPluginAsyncZod = async (app) => {
  const svc = tagsService(app);
  const T = ['tags'];
  const write = app.requireScope('tags:write');

  app.get('/tags', { preHandler: app.requireAuth, schema: { tags: T, response: { 200: z.array(tagDto) } } }, async () => svc.list());
  app.get('/tags/:id', { preHandler: app.requireAuth, schema: { tags: T, params: idParam, response: { 200: tagDto } } }, async (req) => svc.get(req.params.id));

  app.post('/tags', { preHandler: write, schema: { tags: T, body: createTagBody, response: { 201: tagDto } } }, async (req, reply) => {
    reply.status(201);
    return svc.create(req.body, req);
  });
  app.patch('/tags/:id', { preHandler: write, schema: { tags: T, params: idParam, body: patchTagBody, response: { 200: tagDto } } },
    async (req) => svc.patch(req.params.id, req.body, req));

  app.delete('/tags/:id', { preHandler: app.requireScope('tags:write', ['admin', 'manager']), schema: { tags: T, params: idParam, querystring: deleteTagQuery, response: { 200: deleteTagResponse } } },
    async (req) => ({ ok: true as const, removedFrom: await svc.remove(req.params.id, req.query.force, req) }));
};
export default tagRoutes;
