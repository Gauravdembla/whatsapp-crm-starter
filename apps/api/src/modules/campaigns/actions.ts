import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, eq, inArray } from 'drizzle-orm';
import { campaignRecipients, campaigns, whatsappConnections } from '@aoe/db';
import type { z } from 'zod';
import { toE164 } from '@aoe/normaliser';
import { newId } from '../../lib/ids.js';
import { badRequest, conflict } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { enqueuePump } from '../../lib/messaging-queues.js';
import { armCampaign, disarmCampaign } from './arm.js';
import { buildTemplateMessage, mergeTokens, providerFor, type MergeContext } from '../../lib/whatsapp/index.js';
import type { TemplateShape } from '../../lib/whatsapp/payload.js';
import { campaignParams, splitAudience, type CampaignRow, type CampaignsService } from './service.js';
import type { previewBody, resendFailedBody } from './schemas.js';

type Sample = NonNullable<z.infer<typeof previewBody>['sample']>;
const sampleContext = (s: Sample | undefined, fallbackPhone?: string): MergeContext => ({
  contact: { name: s?.name ?? 'Sample Name', email: s?.email ?? 'sample@example.com', phone: s?.phone ?? fallbackPhone ?? '+919999999999', cf: s?.cf ?? {} },
  batch: { label: s?.batchLabel ?? 'Batch-1' },
});

export function campaignActions(app: FastifyInstance, svc: CampaignsService) {
  const db = app.db;
  const shapeOf = (c: CampaignRow): TemplateShape => {
    if (!c.templateSnapshot) throw badRequest('Campaign has no template snapshot');
    return c.templateSnapshot as unknown as TemplateShape;
  };
  const expect = (c: CampaignRow, allowed: string[], verb: string) => {
    if (!allowed.includes(c.status)) throw conflict('invalid_campaign_state', `Cannot ${verb} a ${c.status} campaign`);
  };

  const arm = (c: CampaignRow, startAfter: Date | null) => armCampaign(app, c, startAfter);
  const disarm = (c: CampaignRow) => disarmCampaign(app, c);

  async function submit(id: string, req: FastifyRequest | null) {
    const c = await svc.getRow(id);
    expect(c, ['draft'], 'submit');
    const [conn] = await db.select({ status: whatsappConnections.status, deletedAt: whatsappConnections.deletedAt }).from(whatsappConnections).where(eq(whatsappConnections.id, c.connectionId)).limit(1);
    if (!conn || conn.deletedAt) throw badRequest('Connection no longer exists');
    if (conn.status === 'error') throw conflict('connection_error', 'Connection is in error state; fix it before submitting');
    const future = c.scheduleType === 'scheduled' && c.scheduledAt && c.scheduledAt.getTime() > Date.now() ? c.scheduledAt : null;
    const [u] = await db.update(campaigns).set({ status: future ? 'scheduled' : 'queued' }).where(eq(campaigns.id, c.id)).returning();
    await arm(u!, future);
    await audit(db, req, { action: 'campaign.submit', entityType: 'campaign', entityId: c.id, changes: { after: { status: u!.status, scheduledAt: future } } });
    return svc.get(id);
  }

  async function cancel(id: string, req: FastifyRequest) {
    const c = await svc.getRow(id);
    expect(c, ['scheduled', 'queued', 'running', 'paused'], 'cancel');
    await disarm(c);
    await db.update(campaigns).set({ status: 'cancelled', cancelledAt: new Date() }).where(eq(campaigns.id, c.id));
    await db.update(campaignRecipients).set({ status: 'cancelled' }).where(and(eq(campaignRecipients.campaignId, c.id), inArray(campaignRecipients.status, ['queued', 'sending'])));
    await audit(db, req, { action: 'campaign.cancel', entityType: 'campaign', entityId: c.id });
    return svc.get(id);
  }

  async function pause(id: string, req: FastifyRequest) {
    const c = await svc.getRow(id);
    expect(c, ['running', 'queued'], 'pause');
    await db.update(campaigns).set({ status: 'paused', pauseReason: 'manual' }).where(eq(campaigns.id, c.id));
    await audit(db, req, { action: 'campaign.pause', entityType: 'campaign', entityId: c.id });
    return svc.get(id);
  }

  async function resume(id: string, req: FastifyRequest) {
    const c = await svc.getRow(id);
    expect(c, ['paused'], 'resume');
    const [conn] = await db.select({ status: whatsappConnections.status }).from(whatsappConnections).where(eq(whatsappConnections.id, c.connectionId)).limit(1);
    if (conn?.status === 'error') throw conflict('connection_error', 'Connection is in error state; fix it before resuming');
    const started = !!c.startedAt;
    await db.update(campaigns).set({ status: started ? 'running' : 'queued', pauseReason: null }).where(eq(campaigns.id, c.id));
    if (started) await enqueuePump(app, c.connectionId); else await arm(c, null);
    await audit(db, req, { action: 'campaign.resume', entityType: 'campaign', entityId: c.id });
    return svc.get(id);
  }

  async function triggerNow(id: string, req: FastifyRequest) {
    const c = await svc.getRow(id);
    expect(c, ['scheduled'], 'trigger');
    await disarm(c);
    const [u] = await db.update(campaigns).set({ status: 'queued', scheduledAt: new Date() }).where(eq(campaigns.id, c.id)).returning();
    await arm(u!, null);
    await audit(db, req, { action: 'campaign.trigger_now', entityType: 'campaign', entityId: c.id });
    return svc.get(id);
  }

  async function uniqueName(base: string) {
    for (let i = 0; i < 50; i++) {
      const name = i === 0 ? base : `${base} ${i + 1}`;
      const [dupe] = await db.select({ id: campaigns.id }).from(campaigns).where(eq(campaigns.name, name)).limit(1);
      if (!dupe) return name;
    }
    throw conflict('campaign_name_exists', 'Could not find a free campaign name');
  }

  async function duplicate(id: string, req: FastifyRequest) {
    const c = await svc.getRow(id);
    const [n] = await db.insert(campaigns).values({
      id: newId(), name: await uniqueName(`${c.name} (copy)`), connectionId: c.connectionId, templateId: c.templateId, templateSnapshot: c.templateSnapshot,
      bodyParams: c.bodyParams, headerParam: c.headerParam, buttonParams: c.buttonParams, audienceType: c.audienceType, audienceRef: c.audienceRef, batchId: c.batchId,
      scheduleType: 'immediate', status: 'draft', source: 'ui', createdBy: req.auth?.kind === 'user' ? req.auth.id : null,
    }).returning();
    await audit(db, req, { action: 'campaign.duplicate', entityType: 'campaign', entityId: n!.id, changes: { after: { from: c.id } } });
    return svc.get(n!.id);
  }

  async function resendFailed(id: string, body: z.infer<typeof resendFailedBody>, req: FastifyRequest) {
    const c = await svc.getRow(id);
    expect(c, ['completed', 'cancelled', 'paused'], 'resend failed of');
    const audience = splitAudience({ type: 'parent_failed', parentCampaignId: c.id, ...(body.errorCodes?.length ? { errorCodes: body.errorCodes } : {}) });
    const [n] = await db.insert(campaigns).values({
      id: newId(), name: await uniqueName(body.name ?? `${c.name} - resend`), connectionId: c.connectionId, templateId: c.templateId, templateSnapshot: c.templateSnapshot,
      bodyParams: c.bodyParams, headerParam: c.headerParam, buttonParams: c.buttonParams, ...audience, parentCampaignId: c.id,
      scheduleType: 'immediate', status: 'draft', source: 'ui', createdBy: req.auth?.kind === 'user' ? req.auth.id : null,
    }).returning();
    await audit(db, req, { action: 'campaign.resend_failed', entityType: 'campaign', entityId: n!.id, changes: { after: { parent: c.id, errorCodes: body.errorCodes ?? null } } });
    return submit(n!.id, req);
  }

  async function preview(id: string, sample?: Sample) {
    const c = await svc.getRow(id);
    const t = shapeOf(c);
    const snap = c.templateSnapshot as Record<string, unknown>;
    const ctx = sampleContext(sample);
    const p = campaignParams(c);
    const fill = (text: string | null, values: string[] | Record<string, string>) => {
      if (!text) return null;
      const arr = Array.isArray(values) ? values : null;
      return text.replace(/\{\{\s*(\w+)\s*\}\}/g, (_m, k: string) => mergeTokens(arr ? arr[Number(k) - 1] ?? '' : (values as Record<string, string>)[k] ?? '', ctx));
    };
    const header = t.headerFormat === 'TEXT' ? fill(snap['headerText'] as string | null, p.headerParam?.kind === 'text' ? [p.headerParam.text] : []) : null;
    const buttons = t.buttons.map((b) => {
      const v = p.buttonParams?.find((bp) => bp.index === b.index)?.value;
      return { index: b.index, type: b.type, text: b.text ?? null, value: v ? mergeTokens(v, ctx) : null };
    });
    return { header, headerFormat: t.headerFormat, body: fill(snap['bodyText'] as string | null, p.bodyParams), footer: (snap['footerText'] as string | null) ?? null, buttons, message: buildTemplateMessage(ctx.contact.phone!, t, p, ctx) };
  }

  async function testSend(id: string, phone: string, sample: Sample | undefined, req: FastifyRequest) {
    const c = await svc.getRow(id);
    const to = toE164(phone);
    if (!to) throw badRequest('Invalid phone number');
    const [conn] = await db.select().from(whatsappConnections).where(eq(whatsappConnections.id, c.connectionId)).limit(1);
    if (!conn) throw badRequest('Connection no longer exists');
    const ctx = sampleContext(sample, to);
    const msg = buildTemplateMessage(to, shapeOf(c), campaignParams(c), ctx);
    const r = await providerFor(app, conn).sendTemplate(msg);
    await audit(db, req, { action: 'campaign.test_send', entityType: 'campaign', entityId: c.id, changes: { after: { to, ok: r.ok } } });
    return r.ok ? { ok: true as const, wamid: r.wamid } : { ok: false as const, error: r.error };
  }

  return { submit, cancel, pause, resume, triggerNow, duplicate, resendFailed, preview, testSend };
}
