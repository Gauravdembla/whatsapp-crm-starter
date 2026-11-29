import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { sql } from 'drizzle-orm';
import { audit } from '../../lib/audit.js';
import { enqueueTrackedJob } from '../../lib/jobs.js';
import { QUEUES } from '../../plugins/boss.js';
import { loadWabaSettings } from './settings.js';
import { effective, bmDailyCap } from './state.js';
import { wabaListDto, wabaListQuery } from './schemas.js';

interface Row { number: string; bm: string | null; channel_name: string | null; platform: string; sheet_quality: string | null; sheet_limit: string | null; sheet_status: string | null;
  live_quality: string | null; live_status: string | null; live_bm_limit: string | null; name_status: string | null; live_checked_at: string | null; live_error: string | null; excluded_reason: string | null }

/** Every sending number with its BM and live state from Meta. */
const wabaNumbersRoutes: FastifyPluginAsyncZod = async (app) => {
  const T = ['waba-numbers'];
  const staff = app.requireUser(['admin', 'manager']);
  app.get('/waba-numbers', { preHandler: staff, schema: { tags: T, querystring: wabaListQuery, response: { 200: wabaListDto } } }, async (req) => {
    const s = await loadWabaSettings(app);
    const rows = (await app.db.execute(sql`select * from waba_numbers ${req.query.bm ? sql`where bm = ${req.query.bm}` : sql``} order by bm nulls last, number`)).rows as unknown as Row[];
    const data = rows.map((r) => {
      const e = effective({ ...r, liveCheckedAt: r.live_checked_at ? new Date(r.live_checked_at) : null });
      return { number: r.number, bm: r.bm, channelName: r.channel_name, platform: r.platform, quality: e.quality, qualitySource: e.qualitySource, status: e.status, bmLimit: e.limit,
        nameStatus: r.name_status, liveCheckedAt: r.live_checked_at ? new Date(r.live_checked_at) : null, liveError: r.live_error, excludedReason: e.excludedReason };
    });
    const by = new Map<string, typeof data>();
    for (const d of data) { const k = d.bm ?? '(no BM)'; by.set(k, [...(by.get(k) ?? []), d]); }
    const bms = [...by.entries()].map(([bm, list]) => {
      const limit = list.find((x) => x.bmLimit)?.bmLimit ?? null;
      return { bm, numbers: list.length, usable: list.filter((x) => !x.excludedReason).length, green: list.filter((x) => x.quality === 'GREEN').length, yellow: list.filter((x) => x.quality === 'YELLOW').length,
        red: list.filter((x) => x.quality === 'RED').length, bmLimit: limit, live: list.some((x) => x.qualitySource === 'meta'), dailyCap: bmDailyCap(limit) };
    }).sort((a, b) => b.numbers - a.numbers);
    return { lastRun: s.lastRun ?? null, bms, data };
  });
  app.post('/waba-numbers/refresh', { preHandler: staff, schema: { tags: T, summary: 'Read the sheet and ask Meta now', response: { 202: z.object({ jobId: z.string() }) } } }, async (req, reply) => {
    const jobId = await enqueueTrackedJob(app, QUEUES.wabaRegistryRefresh, {}, { createdBy: req.auth?.kind === 'user' ? req.auth.id : null, singletonKey: 'waba-refresh' });
    await audit(app.db, req, { action: 'waba_numbers.refresh', entityType: 'integration_settings', entityId: 'waba_registry', changes: {} });
    return reply.code(202).send({ jobId });
  });
};
export default wabaNumbersRoutes;
