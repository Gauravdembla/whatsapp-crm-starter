import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { and, eq, inArray } from 'drizzle-orm';
import { batches } from '@aoe/db';
import { audit } from '../../lib/audit.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { enqueueTrackedJob } from '../../lib/jobs.js';
import { QUEUES } from '../../plugins/boss.js';
import { loadTmcDeleteKey, loadTmcSettings, saveTmcSettings, TMC_SETTINGS_KEY } from './settings.js';
import { clearOldFromTmc } from './upload.js';

const settingsDto = z.object({
  enabled: z.boolean(), url: z.string().url(), chunkSize: z.number().int(), parallel: z.number().int(),
  deleteEnabled: z.boolean(), deleteUrl: z.string().url(), clearAfterDays: z.number().int(), hasDeleteKey: z.boolean().describe('A bulkdelete key is saved; the key itself is never returned'),
});
const settingsBody = z.object({
  enabled: z.boolean().optional(), url: z.string().trim().url().max(500).optional(), chunkSize: z.number().int().min(50).max(2000).optional(), parallel: z.number().int().min(1).max(10).optional(),
  deleteEnabled: z.boolean().optional(), deleteUrl: z.string().trim().url().max(500).optional(), clearAfterDays: z.number().int().min(1).max(60).optional(),
  deleteKey: z.string().trim().min(8).max(500).optional().describe('Write-only: tmc\'s CAMPAIGN_DATA_DELETE_KEY'),
});
const clearDto = z.object({ batches: z.number(), deleted: z.number(), runs: z.array(z.string()), error: z.string().nullable() });
const uploadBody = z.object({ batchIds: z.array(z.string().uuid()).min(1).max(500).optional().describe('Only these batches; omit for every batch of the run') });

/** legacy.example.com campaign_data: settings, and uploading a run's batches on demand (14 Oct 2026). */
const tmcRoutes: FastifyPluginAsyncZod = async (app) => {
  const T = ['tmc'];
  const view = async () => ({ ...(await loadTmcSettings(app)), hasDeleteKey: (await loadTmcDeleteKey(app)) !== null });
  app.get('/tmc/settings', { preHandler: app.requireUser(['admin', 'manager']), schema: { tags: T, response: { 200: settingsDto } } }, view);
  app.put('/tmc/settings', { preHandler: app.requireUser(['admin']), schema: { tags: T, summary: 'Switch the automatic upload or the deleting on or off, change where it posts, or save the delete key (never shown again)', body: settingsBody, response: { 200: settingsDto } } }, async (req) => {
    const { deleteKey, ...patch } = req.body;
    const next = await saveTmcSettings(app, patch, deleteKey);
    await audit(app.db, req, { action: 'tmc.settings', entityType: 'integration_settings', entityId: TMC_SETTINGS_KEY, changes: { after: { ...next, deleteKeyChanged: Boolean(deleteKey) } } });
    return view();
  });
  app.post('/tmc/clear-old', { preHandler: app.requireUser(['admin']), schema: { tags: T, summary: 'Clear campaigns older than clearAfterDays from tmc now; dryRun only counts', body: z.object({ dryRun: z.boolean().default(true) }), response: { 200: clearDto } } }, async (req) => {
    const r = await clearOldFromTmc(app, new Date(), req.body.dryRun);
    if (!req.body.dryRun) await audit(app.db, req, { action: 'tmc.clear_old', entityType: 'integration_settings', entityId: TMC_SETTINGS_KEY, changes: { after: r } });
    return r;
  });
  app.post('/batch-runs/:id/tmc-upload', {
    preHandler: app.requireUser(['admin', 'manager']),
    schema: { tags: T, summary: 'Upload a run\'s rows (batch id, name, mobile) to tmc campaign_data, all batches or the chosen ones', params: z.object({ id: z.string().uuid() }), body: uploadBody, response: { 202: z.object({ jobId: z.string().uuid(), batches: z.number() }) } },
  }, async (req, reply) => {
    const ids = req.body.batchIds ?? null;
    const rows = await app.db.select({ id: batches.id }).from(batches).where(and(eq(batches.runId, req.params.id), ids ? inArray(batches.id, ids) : undefined));
    if (!rows.length) throw ids ? badRequest('None of those batches belong to this run') : notFound('Run');
    const jobId = await enqueueTrackedJob(app, QUEUES.batchTmcUpload, { runId: req.params.id, batchIds: ids }, { createdBy: req.auth?.kind === 'user' ? req.auth.id : null, total: rows.length });
    await audit(app.db, req, { action: 'batch_run.tmc_upload', entityType: 'batch_run', entityId: req.params.id, changes: { after: { batches: rows.length, chosen: ids !== null } } });
    return reply.code(202).send({ jobId, batches: rows.length });
  });
};
export default tmcRoutes;
