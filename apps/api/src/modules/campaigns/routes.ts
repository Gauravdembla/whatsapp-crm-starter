import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { RECIPIENT_STATUSES } from '@aoe/shared';
import { campaignsService } from './service.js';
import { campaignActions } from './actions.js';
import { paged } from '../../lib/pagination.js';
import { okResponse } from '../auth/schemas.js';
import { STREAM_LIMIT, countRecipients, enqueueCsvExport, streamCsv } from './export.js';
import {
  campaignDto, createCampaignBody, patchCampaignBody, listCampaignsQuery, recipientDto, recipientsQuery, errorSummaryDto,
  previewBody, previewDto, testSendBody, resendFailedBody, idParam, statsDto,
} from './schemas.js';

const providerErrorDto = z.object({ code: z.number(), title: z.string(), message: z.string(), details: z.string().optional(), httpStatus: z.number() });
const testSendDto = z.object({ ok: z.boolean(), wamid: z.string().optional(), error: providerErrorDto.optional() });

const campaignRoutes: FastifyPluginAsyncZod = async (app) => {
  const svc = campaignsService(app);
  const act = campaignActions(app, svc);
  const T = ['campaigns'];
  const read = app.requireScope('campaigns:read', ['admin', 'manager', 'agent']);
  const write = app.requireScope('campaigns:write', ['admin', 'manager']);
  const P = { params: idParam };
  const created = async (id: string) => svc.get(id);

  app.get('/campaigns', { preHandler: read, schema: { tags: T, querystring: listCampaignsQuery, response: { 200: paged(campaignDto) } } }, async (req) => svc.list(req.query));
  app.get('/campaigns/:id', { preHandler: read, schema: { tags: T, ...P, response: { 200: campaignDto } } }, async (req) => svc.get(req.params.id));

  app.post('/campaigns', { preHandler: write, schema: { tags: T, body: createCampaignBody, response: { 201: campaignDto } } }, async (req, reply) => {
    const idem = req.headers['idempotency-key'];
    const c = await svc.create(req.body, req, typeof idem === 'string' ? idem : undefined);
    reply.status(201);
    if (req.body.submit && c.status === 'draft') return act.submit(c.id, req);
    return created(c.id);
  });
  app.patch('/campaigns/:id', { preHandler: write, schema: { tags: T, ...P, body: patchCampaignBody, response: { 200: campaignDto } } }, async (req) => {
    const c = await svc.update(req.params.id, req.body, req);
    return svc.get(c.id);
  });
  app.delete('/campaigns/:id', { preHandler: write, schema: { tags: T, ...P, response: { 200: okResponse } } }, async (req) => { await svc.remove(req.params.id, req); return { ok: true as const }; });

  app.post('/campaigns/:id/submit', { preHandler: write, schema: { tags: T, ...P, response: { 200: campaignDto } } }, async (req) => act.submit(req.params.id, req));
  app.post('/campaigns/:id/cancel', { preHandler: write, schema: { tags: T, ...P, response: { 200: campaignDto } } }, async (req) => act.cancel(req.params.id, req));
  app.post('/campaigns/:id/pause', { preHandler: write, schema: { tags: T, ...P, response: { 200: campaignDto } } }, async (req) => act.pause(req.params.id, req));
  app.post('/campaigns/:id/resume', { preHandler: write, schema: { tags: T, ...P, response: { 200: campaignDto } } }, async (req) => act.resume(req.params.id, req));
  app.post('/campaigns/:id/trigger-now', { preHandler: write, schema: { tags: T, ...P, response: { 200: campaignDto } } }, async (req) => act.triggerNow(req.params.id, req));
  // Name-based shortcuts for spreadsheet / automation callers that know the campaign name, not the id.
  const N = { params: z.object({ name: z.string().min(1).max(200) }) };
  app.post('/campaigns/by-name/:name/trigger-now', { preHandler: write, schema: { tags: T, ...N, response: { 200: campaignDto } } }, async (req) => act.triggerNow((await svc.getByName(req.params.name)).id, req));
  app.post('/campaigns/by-name/:name/cancel', { preHandler: write, schema: { tags: T, ...N, response: { 200: campaignDto } } }, async (req) => act.cancel((await svc.getByName(req.params.name)).id, req));
  app.get('/campaigns/by-name/:name', { preHandler: read, schema: { tags: T, ...N, response: { 200: campaignDto } } }, async (req) => svc.get((await svc.getByName(req.params.name)).id));
  app.post('/campaigns/:id/duplicate', { preHandler: write, schema: { tags: T, ...P, response: { 201: campaignDto } } }, async (req, reply) => { reply.status(201); return act.duplicate(req.params.id, req); });
  app.post('/campaigns/:id/resend-failed', { preHandler: write, schema: { tags: T, ...P, body: resendFailedBody.default({}), response: { 201: campaignDto } } }, async (req, reply) => { reply.status(201); return act.resendFailed(req.params.id, req.body ?? {}, req); });
  app.post('/campaigns/:id/preview', { preHandler: read, schema: { tags: T, ...P, body: previewBody.default({}), response: { 200: previewDto } } }, async (req) => act.preview(req.params.id, req.body?.sample));
  app.post('/campaigns/:id/test-send', { preHandler: write, schema: { tags: T, ...P, body: testSendBody, response: { 200: testSendDto } } }, async (req) => act.testSend(req.params.id, req.body.phone, req.body.sample, req));

  app.get('/campaigns/:id/recipients', { preHandler: read, schema: { tags: T, ...P, querystring: recipientsQuery, response: { 200: paged(recipientDto) } } }, async (req) => svc.recipients(req.params.id, req.query));
  app.get('/campaigns/:id/errors', { preHandler: read, schema: { tags: T, ...P, response: { 200: errorSummaryDto } } }, async (req) => svc.errors(req.params.id));

  app.get('/campaigns/:id/export.csv', { preHandler: read, schema: { tags: T, ...P, querystring: z.object({ status: z.enum(RECIPIENT_STATUSES).optional() }), response: { 202: z.object({ exportId: z.string().uuid() }) } } }, async (req, reply) => {
    const c = await svc.getRow(req.params.id);
    const n = await countRecipients(app, c.id, req.query.status);
    if (n <= STREAM_LIMIT) { streamCsv(app, reply, c.id, req.query.status, `${c.name.replace(/[^\w.-]+/g, '_')}${req.query.status ? `-${req.query.status}` : ''}.csv`); return reply; }
    const exportId = await enqueueCsvExport(app, c.id, req.query.status, req.auth?.kind === 'user' ? req.auth.id : null);
    reply.status(202); return { exportId };
  });

  /** SSE: campaign_stats every second until the campaign reaches a terminal status or the client disconnects. */
  app.get('/campaigns/:id/events', { preHandler: read, schema: { tags: T, ...P, response: { 200: z.object({ status: z.string(), stats: statsDto }) } } }, async (req, reply) => {
    const first = await svc.statsSnapshot(req.params.id);
    if (!first) return reply.callNotFound();
    reply.raw.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    reply.hijack();
    let closed = false;
    const finish = () => { if (!closed) { closed = true; clearInterval(timer); reply.raw.end(); } };
    req.raw.on('close', finish);
    const push = async () => {
      const snap = await svc.statsSnapshot(req.params.id).catch(() => null);
      if (closed) return;
      if (!snap) return finish();
      reply.raw.write(`event: stats\ndata: ${JSON.stringify(snap)}\n\n`);
      if (snap.status === 'completed' || snap.status === 'cancelled') { reply.raw.write('event: end\ndata: {}\n\n'); finish(); }
    };
    const timer = setInterval(() => { void push(); }, 1000);
    await push();
    return reply;
  });
};
export default campaignRoutes;
