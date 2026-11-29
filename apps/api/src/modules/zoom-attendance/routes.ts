import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { sql, type SQL } from 'drizzle-orm';
import { audit } from '../../lib/audit.js';
import { notFound } from '../../lib/errors.js';
import { enqueueTrackedJob } from '../../lib/jobs.js';
import { QUEUES } from '../../plugins/boss.js';
import { loadZoomSettings } from './settings.js';
import { factorFor, loadWebinarDisplay, saveWebinarDisplay, scaleCounts, webinarDisplay } from './display.js';
import { listQuery, syncResponse, webinarDetailDto, webinarListDto } from './schemas.js';

interface FunnelRow { registered: number; present: number; avg_minutes: number | null; watched60: number; paid: number; matched: number }
const FUNNEL = sql`count(*)::int as registered, count(*) filter (where a.present = 1)::int as present,
  round(avg(a.minutes) filter (where a.present = 1))::int as avg_minutes, count(*) filter (where a.minutes >= 60)::int as watched60,
  count(*) filter (where a.registration_status ilike 'paid')::int as paid, count(a.contact_id)::int as matched`;
const funnel = (r: FunnelRow) => ({
  registered: r.registered, present: r.present, showUpPercent: r.registered ? Math.round((r.present * 1000) / r.registered) / 10 : null,
  avgMinutes: r.avg_minutes, watched60: r.watched60, paid: r.paid, matched: r.matched,
});
interface WebinarRow extends FunnelRow { id: string; webinar_date: string; tab_title: string; zoom_id: string; topic: string | null; duration_minutes: number | null; status: string; error: string | null; synced_at: string }
const webinarOut = (w: WebinarRow) => ({
  id: w.id, webinarDate: w.webinar_date, tabTitle: w.tab_title, zoomId: w.zoom_id, topic: w.topic, durationMinutes: w.duration_minutes,
  status: w.status as 'synced' | 'empty' | 'failed', error: w.error, syncedAt: new Date(w.synced_at), ...funnel(w),
});

/** Zoom attendance from the team's Zoom Fetch sheet: per webinar, per data set and per ad campaign. */
const zoomAttendanceRoutes: FastifyPluginAsyncZod = async (app) => {
  const T = ['zoom'];
  const staff = app.requireUser(['admin', 'manager']);
  const webinars = (where: SQL, limit: number) => app.db.execute(sql`
    select w.id, w.webinar_date::text, w.tab_title, w.zoom_id, w.topic, w.duration_minutes, w.status, w.error, w.synced_at, f.*
    from zoom_webinars w cross join lateral (select ${FUNNEL} from zoom_attendance a where a.webinar_id = w.id) f
    where ${where} order by w.webinar_date desc, w.tab_title limit ${limit}`);

  app.get('/zoom/webinars', { preHandler: staff, schema: { tags: T, querystring: listQuery, response: { 200: webinarListDto } } }, async (req) => {
    const s = await loadZoomSettings(app);
    const rows = (await webinars(sql`true`, req.query.limit)).rows as unknown as WebinarRow[];
    const d = await loadWebinarDisplay(app);
    return { spreadsheetId: s.spreadsheetId, lastRun: s.lastRun ?? null, data: rows.map((w) => webinarOut(scaleCounts(w, factorFor(d, w.id, w.registered)))) };
  });

  app.get('/zoom/webinars/:id', { preHandler: staff, schema: { tags: T, params: z.object({ id: z.string().uuid() }), response: { 200: webinarDetailDto } } }, async (req) => {
    const [w] = (await webinars(sql`w.id = ${req.params.id}`, 1)).rows as unknown as WebinarRow[];
    if (!w) throw notFound('Webinar not found');
    const k = factorFor(await loadWebinarDisplay(app), w.id, w.registered);
    const by = async (col: SQL) => ((await app.db.execute(sql`select coalesce(nullif(${col}, ''), '(none)') as value, ${FUNNEL}
      from zoom_attendance a where a.webinar_id = ${w.id} group by 1 order by count(*) desc limit 60`)).rows as unknown as (FunnelRow & { value: string })[])
      .map((r) => ({ value: r.value, ...funnel(scaleCounts(r, k)) }));
    return { webinar: webinarOut(scaleCounts(w, k)), byLeadSource: await by(sql`a.lead_source`), byCampaign: await by(sql`a.utm_campaign`) };
  });

  const showcaseOnly = () => { if (!app.config.SHOWCASE) throw notFound('Figures can only be set on the showcase copy'); };
  const displayList = z.object({ data: z.array(z.object({ id: z.string().uuid(), webinarDate: z.string(), topic: z.string().nullable(), actual: z.number(), set: z.number().nullable() })) });
  app.get('/zoom/webinars/display', {
    preHandler: app.requireUser(['admin']),
    schema: { tags: T, summary: 'Showcase copy only: each webinar\'s Registered figure, real and set by hand', response: { 200: displayList } },
  }, async () => {
    showcaseOnly();
    const d = await loadWebinarDisplay(app);
    const rows = (await webinars(sql`true`, 60)).rows as unknown as WebinarRow[];
    return { data: rows.map((w) => ({ id: w.id, webinarDate: w.webinar_date, topic: w.topic ?? w.tab_title, actual: w.registered, set: d.registered[w.id] ?? null })) };
  });
  app.put('/zoom/webinars/display', {
    preHandler: app.requireUser(['admin']),
    schema: { tags: T, summary: 'Showcase copy only: set webinars\' Registered figures (a webinar left out shows its real one)', body: webinarDisplay, response: { 200: webinarDisplay } },
  }, async (req) => {
    showcaseOnly();
    const before = await loadWebinarDisplay(app);
    const after = await saveWebinarDisplay(app, req.body);
    await audit(app.db, req, { action: 'zoom.display.save', entityType: 'integration_settings', entityId: 'webinar_display', changes: { before, after } });
    return after;
  });

  app.post('/zoom/sync', { preHandler: staff, schema: { tags: T, summary: 'Check the Zoom sheet now instead of waiting for the next 15-minute check', response: { 202: syncResponse } } }, async (req, reply) => {
    const jobId = await enqueueTrackedJob(app, QUEUES.zoomAttendanceSync, {}, { createdBy: req.auth?.kind === 'user' ? req.auth.id : null, singletonKey: 'zoom-sync' });
    await audit(app.db, req, { action: 'zoom.sync', entityType: 'integration_settings', entityId: 'zoom_attendance_sync', changes: {} });
    return reply.code(202).send({ jobId });
  });
};
export default zoomAttendanceRoutes;
