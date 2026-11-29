import fp from 'fastify-plugin';
import type { FastifyInstance } from 'fastify';
import { PgBoss, type Queue } from 'pg-boss';

declare module 'fastify' {
  interface FastifyInstance { boss: PgBoss }
}

/**
 * pg-boss client shared by API (enqueue only) and worker (enqueue + work).
 * Queues are created lazily by `ensureQueue`; handlers are registered in src/jobs/*.
 */
export default fp(async (app: FastifyInstance, opts: { connectionString: string; schema: string; start?: boolean }) => {
  const boss = new PgBoss({
    connectionString: opts.connectionString, schema: opts.schema,
    maintenanceIntervalSeconds: 120,
    supervise: opts.start !== false,
  });
  boss.on('error', (err: unknown) => app.log.error({ err }, 'pg-boss error'));
  if (opts.start !== false) await boss.start();
  app.decorate('boss', boss);
  app.addHook('onClose', async () => { if (opts.start !== false) await boss.stop({ graceful: true, timeout: 10_000 }); });
}, { name: 'boss' });

export const QUEUES = {
  campaignStart: 'campaign.start', campaignMaterialize: 'campaign.materialize', connectionPump: 'connection.pump',
  campaignFinalize: 'campaign.finalize', campaignReconcile: 'campaign.reconcile', templatesSync: 'templates.sync',
  connectionHealth: 'connection.health', mediaEnsure: 'media.ensure', webhookInboxProcess: 'webhook.inbox.process',
  webhookForwardLegacy: 'webhook.forward_legacy', eventsFanout: 'events.fanout', eventsDeliver: 'events.deliver',
  messageEventsFlush: 'message_events.flush',
  webinarTransition: 'webinar.transition', batchReserve: 'batch.reserve', batchExport: 'batch.export', batchTmcUpload: 'batch.tmc_upload', tmcClearOld: 'tmc.clear_old',
  contactsImport: 'contacts.import', contactsImportCheck: 'contacts.import_check', dataImportRun: 'data_import.run', contactsBulkOp: 'contacts.bulk_op', exportsCsv: 'exports.csv',
  sheetSync: 'sheets.sync', sheetSyncHourly: 'sheets.sync_hourly', sheetMissingContacts: 'sheets.missing_contacts', replyOptOutCheck: 'replies.optout_check', webinarYesCheck: 'webinar_yes.check', plannerSuggest: 'planner.suggest', plannerWabaResuggest: 'planner.waba_resuggest', plannerAuto: 'planner.auto', zoomAttendanceSync: 'zoom.attendance_sync', wabaRegistryRefresh: 'waba.registry_refresh', maintenanceNightly: 'maintenance.nightly', countsRefresh: 'counts.refresh', campaignExportCsv: 'campaign.export_csv',
} as const;
export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

export type QueueCreateOptions = Omit<Queue, 'name'>;
export async function ensureQueue(boss: PgBoss, name: QueueName, options: QueueCreateOptions = {} as QueueCreateOptions) {
  try { await boss.createQueue(name, options); } catch (e) { if (!/already exists/i.test(String((e as Error).message))) throw e; }
}

/**
 * createQueue leaves an existing queue as it was first made, so a changed limit in code never
 * reached production. The worker calls this on boot to bring each queue's settings in line;
 * `policy` cannot change after creation and is left alone.
 */
export async function syncQueueSettings(boss: PgBoss, name: QueueName, options: QueueCreateOptions | undefined) {
  if (!options) return;
  const { policy: _policy, partition: _partition, deadLetter: _deadLetter, ...rest } = options;
  if (Object.keys(rest).length) await boss.updateQueue(name, rest);
}
