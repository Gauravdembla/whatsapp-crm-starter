import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { connectionsService } from './service.js';
import { connectionDto, connectionUsageDto, connectionUsageQuery, createConnectionBody, listConnectionsQuery, patchConnectionBody, templateDto, idParam } from './schemas.js';
import { okResponse } from '../auth/schemas.js';

const providerErrorDto = z.object({ code: z.number(), title: z.string(), message: z.string(), details: z.string().optional(), httpStatus: z.number() });
const testResponse = z.object({
  ok: z.boolean(), error: providerErrorDto.optional(),
  health: z.object({ displayPhone: z.string().optional(), verifiedName: z.string().optional(), qualityRating: z.string().optional(), messagingTier: z.string().optional(), nameStatus: z.string().optional() }).optional(),
  connection: connectionDto,
});

const connectionRoutes: FastifyPluginAsyncZod = async (app) => {
  const svc = connectionsService(app);
  const T = ['connections'];
  const write = app.requireScope('connections:write', ['admin']);
  const read = app.requireScope('campaigns:read', ['admin', 'manager', 'agent']);

  app.get('/connections', { preHandler: read, schema: { tags: T, querystring: listConnectionsQuery, response: { 200: z.array(connectionDto) } } }, async (req) => svc.list(req.query));

  /** Sender rotation view: which number ran which campaigns, how many messages and how long it has rested. */
  app.get('/connections/usage', { preHandler: read, schema: { tags: T, querystring: connectionUsageQuery, response: { 200: z.array(connectionUsageDto) } } }, async (req) => svc.usage(req.query.since));

  app.get('/connections/:id', { preHandler: read, schema: { tags: T, params: idParam, response: { 200: connectionDto } } }, async (req) => svc.get(req.params.id));

  app.post('/connections', { preHandler: write, schema: { tags: T, body: createConnectionBody, response: { 201: connectionDto } } }, async (req, reply) => {
    reply.status(201); return svc.create(req.body, req);
  });
  app.patch('/connections/:id', { preHandler: write, schema: { tags: T, params: idParam, body: patchConnectionBody, response: { 200: connectionDto } } }, async (req) => svc.update(req.params.id, req.body, req));
  app.delete('/connections/:id', { preHandler: write, schema: { tags: T, params: idParam, response: { 200: okResponse } } }, async (req) => {
    await svc.softDelete(req.params.id, req); return { ok: true as const };
  });

  app.post('/connections/:id/test', { preHandler: write, schema: { tags: T, params: idParam, response: { 200: testResponse } } }, async (req) => svc.test(req.params.id));

  app.post('/connections/:id/templates/sync', { preHandler: write, schema: { tags: T, params: idParam, response: { 202: z.object({ jobId: z.string().uuid() }) } } }, async (req, reply) => {
    const jobId = await svc.enqueueTemplateSync(req.params.id, req);
    reply.status(202); return { jobId };
  });

  app.get('/connections/:id/templates', { preHandler: read, schema: { tags: T, params: idParam, querystring: z.object({ status: z.string().optional(), q: z.string().optional() }), response: { 200: z.array(templateDto) } } },
    async (req) => svc.listTemplates(req.params.id, req.query) as never);

  app.get('/templates/:id', { preHandler: read, schema: { tags: T, params: idParam, response: { 200: templateDto } } }, async (req) => svc.getTemplate(req.params.id) as never);
};
export default connectionRoutes;
