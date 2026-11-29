import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { createReadStream } from 'node:fs';
import { paged } from '../../lib/pagination.js';
import { exportsService } from './service.js';
import { createExportBody, exportAccepted, exportDto, exportIdParam, listExportsQuery } from './schemas.js';

/** Contact CSV exports run as `exports.csv` jobs; `/exports/:id/download` also serves campaign exports written by `campaign.export_csv`. */
const exportRoutes: FastifyPluginAsyncZod = async (app) => {
  const svc = exportsService(app);
  const T = ['exports'];
  const write = app.requireScope('exports:write', ['admin', 'manager']);
  const read = app.requireScope('exports:write', ['admin', 'manager', 'agent']);

  app.post('/exports', { preHandler: write, schema: { tags: T, body: createExportBody, response: { 202: exportAccepted } } }, async (req, reply) => {
    reply.status(202);
    return svc.create(req.body, req);
  });
  app.get('/exports', { preHandler: read, schema: { tags: T, querystring: listExportsQuery, response: { 200: paged(exportDto) } } }, async (req) => svc.list(req.query));
  app.get('/exports/:id', { preHandler: read, schema: { tags: T, params: exportIdParam, response: { 200: exportDto } } }, async (req) => svc.get(req.params.id));

  app.get('/exports/:id/download', { preHandler: read, schema: { tags: T, params: exportIdParam } }, async (req, reply) => {
    const f = await svc.fileFor(req.params.id);
    return reply
      .header('content-type', 'text/csv; charset=utf-8')
      .header('content-length', String(f.size))
      .header('content-disposition', `attachment; filename="${f.filename}"`)
      .header('cache-control', 'private, no-store')
      .send(createReadStream(f.path));
  });
};
export default exportRoutes;
