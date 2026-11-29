import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { bulkService } from './service.js';
import { bulkAccepted, bulkDeleteBody, bulkEditBody, bulkLifecycleBody, bulkSuppressBody, bulkTagBody } from './schemas.js';

/** Bulk operations run as tracked jobs (`contacts.bulk_op`); every route answers 202 with the job id to poll on /jobs/:id. */
const bulkRoutes: FastifyPluginAsyncZod = async (app) => {
  const svc = bulkService(app);
  const T = ['contacts-bulk'];
  const guard = app.requireScope('contacts:bulk', ['admin', 'manager']);
  const R = { 202: bulkAccepted };

  app.post('/contacts/bulk/tag', { preHandler: guard, schema: { tags: T, body: bulkTagBody, response: R } }, async (req, reply) => {
    reply.status(202); return svc.enqueue('tag', req.body.target, { tags: req.body.tags, mode: req.body.mode }, req);
  });
  app.post('/contacts/bulk/edit', { preHandler: guard, schema: { tags: T, body: bulkEditBody, response: R } }, async (req, reply) => {
    reply.status(202); return svc.enqueue('edit', req.body.target, { set: req.body.set }, req);
  });
  app.post('/contacts/bulk/delete', { preHandler: guard, schema: { tags: T, body: bulkDeleteBody, response: R } }, async (req, reply) => {
    reply.status(202); return svc.enqueue('delete', req.body.target, {}, req);
  });
  app.post('/contacts/bulk/lifecycle', { preHandler: guard, schema: { tags: T, body: bulkLifecycleBody, response: R } }, async (req, reply) => {
    reply.status(202); return svc.enqueue('lifecycle', req.body.target, { lifecycle: req.body.lifecycle }, req);
  });
  app.post('/contacts/bulk/suppress', { preHandler: guard, schema: { tags: T, body: bulkSuppressBody, response: R } }, async (req, reply) => {
    reply.status(202); return svc.enqueue('suppress', req.body.target, { reason: req.body.reason ?? null }, req);
  });
};
export default bulkRoutes;
