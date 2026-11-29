import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { format } from '@fast-csv/format';
import { csvSafe } from '../../lib/csv.js';
import { reportsService } from './service.js';
import { dataUsageDto, dataUsageQuery, runDataUsedDto } from './schemas.js';
import { idParam } from '../batches/schemas.js';

/** Which data sets each run took people from, per run and per day, so the log of what was used survives. */
const reportRoutes: FastifyPluginAsyncZod = async (app) => {
  const svc = reportsService(app);
  const T = ['reports'];
  const read = app.requireScope('campaigns:read', ['admin', 'manager', 'agent']);

  app.get('/batch-runs/:id/data-used', {
    preHandler: read,
    schema: { tags: T, summary: 'How many of a run\'s people came from each data set', params: idParam, response: { 200: runDataUsedDto } },
  }, async (req) => svc.runDataUsed(req.params.id));

  app.get('/reports/data-usage', {
    preHandler: read,
    schema: {
      tags: T, summary: 'People reserved per day and data set',
      description: 'Every batch run created in the window (IST days, at most 92), grouped by day and by the contacts\' lead source.',
      querystring: dataUsageQuery, response: { 200: dataUsageDto },
    },
  }, async (req) => svc.dataUsage(req.query));

  app.get('/reports/data-usage.csv', {
    preHandler: read,
    schema: { tags: T, summary: 'The same log as a CSV: one row per day, run and data set', querystring: dataUsageQuery },
  }, async (req, reply) => {
    const usage = await svc.dataUsage(req.query);
    reply.raw.writeHead(200, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="data-usage-${req.query.from}-to-${req.query.to}.csv"` });
    reply.hijack();
    const csv = format({ headers: ['Day', 'Runs', 'Data set', 'People'] });
    csv.pipe(reply.raw);
    for (const d of usage.days) {
      const runs = d.runs.map((r) => r.runLabel ?? r.runId).join(' + ');
      for (const r of d.rows) csv.write([d.day, runs, r.leadSource, String(r.people)].map(csvSafe));
      csv.write([d.day, runs, '(total)', String(d.total)].map(csvSafe));
    }
    csv.end();
    return reply;
  });
};
export default reportRoutes;
