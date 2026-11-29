import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { sheetSyncService } from './service.js';
import { autoSyncBody, autoSyncDto, missingContactsBody, missingContactsResponse, putSourcesBody, runSyncBody, runSyncResponse, sourceIdParam, sourceTabsResponse, sourcesResponse } from './schemas.js';

/** Pulling the campaign sheets into the CRM on demand: which sheets, and a button to re-read them. */
const sheetSyncRoutes: FastifyPluginAsyncZod = async (app) => {
  const svc = sheetSyncService(app);
  const T = ['sheet-sync'];
  const read = app.requireUser(['admin', 'manager']);
  const write = app.requireUser(['admin']);

  app.get('/sheet-sync/auto', { preHandler: read, schema: { tags: T, summary: 'The hourly automatic sync of payments, unsubscribers and the WABA sender sheet', response: { 200: autoSyncDto } } }, async () => svc.auto());
  app.put('/sheet-sync/auto', { preHandler: write, schema: { tags: T, summary: 'Switch the hourly automatic sync on or off', body: autoSyncBody, response: { 200: autoSyncDto } } }, async (req) => svc.setAuto(req.body.enabled, req));

  app.get('/sheet-sync/sources', {
    preHandler: read,
    schema: { tags: T, summary: 'The spreadsheets this CRM reads, and what each last found', response: { 200: sourcesResponse } },
  }, async () => svc.list());

  app.put('/sheet-sync/sources', {
    preHandler: write,
    schema: { tags: T, summary: 'Replace the list of sheets to read', body: putSourcesBody, response: { 200: sourcesResponse } },
  }, async (req) => svc.replace(req.body.sources, req));

  app.post('/sheet-sync/run', {
    preHandler: read,
    schema: {
      tags: T, summary: 'Read the sheets again now',
      description: 'Runs as a tracked job. Every import is idempotent, so this only adds what is new — a date tab added since last time, fresh unsubscribers, payments not seen before. Omit `sourceId` to sync every configured sheet.',
      body: runSyncBody, response: { 202: runSyncResponse },
    },
  }, async (req, reply) => {
    reply.status(202);
    return svc.run(req.body.sourceId, req.body.tabs, req);
  });

  app.get('/sheet-sync/sources/:id/tabs', {
    preHandler: read,
    schema: { tags: T, summary: 'Tabs of a send-history sheet that people can be brought in from', params: sourceIdParam, response: { 200: sourceTabsResponse } },
  }, async (req) => svc.tabs(req.params.id));

  app.post('/sheet-sync/sources/:id/missing-contacts', {
    preHandler: read,
    schema: {
      tags: T, summary: 'Bring the people in one tab who are not in the CRM yet into it',
      description: 'Runs as a tracked job. With `dryRun` (the default) it only counts. Otherwise it creates the missing people as leads with the sheet\'s name as lead source, then records the tab\'s send history for everyone in it. Existing contacts are not changed.',
      params: sourceIdParam, body: missingContactsBody, response: { 202: missingContactsResponse },
    },
  }, async (req, reply) => {
    reply.status(202);
    return svc.addMissing(req.params.id, req.body, req);
  });
};
export default sheetSyncRoutes;
