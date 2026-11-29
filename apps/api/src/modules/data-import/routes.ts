import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { paged } from '../../lib/pagination.js';
import { dataImportService } from './service.js';
import {
  addSourceBody, historyQuery, importIdParam, listQueueQuery, listSourcesQuery, patchSourceBody, pauseBody, queueBody, queueResponse, queueStateDto,
  sheetImportDto, sourceDto, sourceIdParam, tabsQuery, tabsResponse,
} from './schemas.js';

/** Leads from Google Sheets: register a sheet, see its tabs and their row logs, queue tabs to import one after another. */
const dataImportRoutes: FastifyPluginAsyncZod = async (app) => {
  const svc = dataImportService(app);
  const T = ['data-import'];
  const guard = app.requireUser(['admin', 'manager']);
  const ok = z.object({ ok: z.boolean() });

  app.post('/data-import/sources', { preHandler: guard, schema: { tags: T, summary: 'Add a Google Sheet by its link', body: addSourceBody, response: { 201: sourceDto } } }, async (req, reply) => {
    reply.status(201);
    return svc.add(req.body, req);
  });
  app.get('/data-import/sources', { preHandler: guard, schema: { tags: T, querystring: listSourcesQuery, response: { 200: paged(sourceDto) } } }, async (req) => svc.list(req.query));
  app.get('/data-import/sources/:id', { preHandler: guard, schema: { tags: T, params: sourceIdParam, response: { 200: sourceDto } } }, async (req) => svc.get(req.params.id));
  app.patch('/data-import/sources/:id', { preHandler: guard, schema: { tags: T, params: sourceIdParam, body: patchSourceBody, response: { 200: sourceDto } } }, async (req) => svc.patch(req.params.id, req.body, req));
  app.delete('/data-import/sources/:id', { preHandler: guard, schema: { tags: T, params: sourceIdParam, response: { 200: ok } } }, async (req) => svc.remove(req.params.id, req));

  app.get('/data-import/sources/:id/tabs', {
    preHandler: guard,
    schema: { tags: T, summary: 'The sheet\'s tabs with where each import got to', params: sourceIdParam, querystring: tabsQuery, response: { 200: tabsResponse } },
  }, async (req) => svc.tabs(req.params.id, req.query.refresh));

  app.get('/data-import/sources/:id/history', {
    preHandler: guard, schema: { tags: T, summary: 'Past and current imports of this sheet', params: sourceIdParam, querystring: historyQuery, response: { 200: paged(sheetImportDto) } },
  }, async (req) => svc.listImports({ cursor: req.query.cursor, limit: req.query.limit, sourceId: req.params.id, tab: req.query.tab }));

  app.post('/data-import/queue', {
    preHandler: guard,
    schema: {
      tags: T, summary: 'Queue tabs (or whole sheets) to import one after another',
      description: 'Each tab becomes one import on the single-worker queue: read the new rows, apply the sheet\'s saved mapping, check every row, then wait for a person (or import at once with autoApply when the check finds no conflicts).',
      body: queueBody, response: { 201: queueResponse },
    },
  }, async (req, reply) => {
    reply.status(201);
    return svc.queue(req.body, req);
  });
  app.get('/data-import/queue', { preHandler: guard, schema: { tags: T, querystring: listQueueQuery, response: { 200: paged(sheetImportDto) } } }, async (req) => svc.listImports(req.query));
  app.get('/data-import/queue/state', { preHandler: guard, schema: { tags: T, response: { 200: queueStateDto } } }, async () => svc.queueState());
  app.post('/data-import/queue/pause', { preHandler: guard, schema: { tags: T, body: pauseBody, response: { 200: queueStateDto } } }, async (req) => svc.setPaused(req.body.paused, req));
  app.get('/data-import/imports/:id', { preHandler: guard, schema: { tags: T, params: importIdParam, response: { 200: sheetImportDto } } }, async (req) => svc.getImport(req.params.id));
  app.post('/data-import/imports/:id/cancel', { preHandler: guard, schema: { tags: T, summary: 'Stop an unfinished import; nothing more is written', params: importIdParam, response: { 200: ok } } }, async (req) => svc.cancel(req.params.id, req));
  app.delete('/data-import/queue/:id', { preHandler: guard, schema: { tags: T, summary: 'Remove an import that has not been read yet', params: importIdParam, response: { 200: ok } } }, async (req) => svc.dequeue(req.params.id, req));
};
export default dataImportRoutes;
