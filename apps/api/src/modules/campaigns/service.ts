import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, desc, eq, gt, ilike, isNull, lt, or, sql, type SQL } from 'drizzle-orm';
import { batches, campaignRecipients, campaignStats, campaigns, messageTemplates, whatsappConnections } from '@aoe/db';
import type { z } from 'zod';
import { newId } from '../../lib/ids.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { decodeCursor, encodeCursor } from '../../lib/cursor.js';
import type { CampaignParams } from '../../lib/whatsapp/payload.js';
import { templateShape, templateSnapshot, validateParams } from './validate.js';
import { armCampaign } from './arm.js';
import { customFieldRegistry } from '../custom-fields/registry.js';
import { resolveTarget } from '../contacts/service.js';
import { filterNode } from '../contacts/schemas.js';
import { buildAudience } from '../audience/build.js';
import type { Audience, CampaignDto, CreateCampaignBody, PatchCampaignBody, listCampaignsQuery, recipientsQuery } from './schemas.js';

export type CampaignRow = typeof campaigns.$inferSelect;
type StatsRow = typeof campaignStats.$inferSelect;
const EDITABLE = new Set(['draft', 'scheduled']);
const TERMINAL = new Set(['draft', 'completed', 'cancelled']);

const emptyStats = (): CampaignDto['stats'] => ({ total: 0, queued: 0, sending: 0, sent: 0, delivered: 0, read: 0, failed: 0, skipped: 0, cancelled: 0, firstSentAt: null, lastEventAt: null });

export function toCampaignDto(c: CampaignRow, extra: { connectionName: string | null; templateName: string | null; templateLanguage: string | null; stats: StatsRow | null }): CampaignDto {
  const s = extra.stats;
  return {
    id: c.id, name: c.name, connectionId: c.connectionId, connectionName: extra.connectionName, templateId: c.templateId,
    templateName: extra.templateName ?? (c.templateSnapshot?.['name'] as string | undefined) ?? null,
    templateLanguage: extra.templateLanguage ?? (c.templateSnapshot?.['language'] as string | undefined) ?? null,
    bodyParams: c.bodyParams, headerParam: c.headerParam, buttonParams: c.buttonParams, audienceType: c.audienceType, audienceRef: c.audienceRef,
    scheduleType: c.scheduleType, scheduledAt: c.scheduledAt, status: c.status, pauseReason: c.pauseReason, parentCampaignId: c.parentCampaignId,
    batchId: c.batchId, source: c.source, createdBy: c.createdBy, createdAt: c.createdAt, updatedAt: c.updatedAt, startedAt: c.startedAt,
    completedAt: c.completedAt, cancelledAt: c.cancelledAt,
    stats: s ? { total: s.total, queued: s.queued, sending: s.sending, sent: s.sent, delivered: s.delivered, read: s.read, failed: s.failed, skipped: s.skipped, cancelled: s.cancelled, firstSentAt: s.firstSentAt, lastEventAt: s.lastEventAt } : emptyStats(),
  };
}

export const campaignParams = (c: Pick<CampaignRow, 'bodyParams' | 'headerParam' | 'buttonParams'>): CampaignParams => ({
  bodyParams: c.bodyParams as CampaignParams['bodyParams'], headerParam: c.headerParam as CampaignParams['headerParam'], buttonParams: c.buttonParams as CampaignParams['buttonParams'],
});

export function splitAudience(a: Audience): { audienceType: Audience['type']; audienceRef: Record<string, unknown>; batchId: string | null } {
  const { type, ...ref } = a;
  return { audienceType: type, audienceRef: ref, batchId: type === 'batch' ? a.batchId : null };
}

export function campaignsService(app: FastifyInstance) {
  const db = app.db;

  const joined = () => db.select({ c: campaigns, connectionName: whatsappConnections.name, templateName: messageTemplates.name, templateLanguage: messageTemplates.language, stats: campaignStats })
    .from(campaigns)
    .leftJoin(whatsappConnections, eq(whatsappConnections.id, campaigns.connectionId))
    .leftJoin(messageTemplates, eq(messageTemplates.id, campaigns.templateId))
    .leftJoin(campaignStats, eq(campaignStats.campaignId, campaigns.id));

  async function getRow(id: string): Promise<CampaignRow> {
    const [c] = await db.select().from(campaigns).where(eq(campaigns.id, id)).limit(1);
    if (!c) throw notFound('Campaign');
    return c;
  }
  async function getByName(name: string) {
    const [c] = await db.select({ id: campaigns.id }).from(campaigns).where(eq(campaigns.name, name)).limit(1);
    if (!c) throw notFound('Campaign');
    return c;
  }
  async function get(id: string): Promise<CampaignDto> {
    const [r] = await joined().where(eq(campaigns.id, id)).limit(1);
    if (!r) throw notFound('Campaign');
    return toCampaignDto(r.c, r);
  }

  async function resolveConnection(body: { connectionId?: string; connectionName?: string }) {
    const where = body.connectionId ? eq(whatsappConnections.id, body.connectionId) : body.connectionName ? eq(whatsappConnections.name, body.connectionName) : null;
    if (!where) throw badRequest('connectionId or connectionName is required');
    const [c] = await db.select().from(whatsappConnections).where(and(where, isNull(whatsappConnections.deletedAt))).limit(1);
    if (!c) throw notFound('Connection');
    return c;
  }
  async function resolveTemplate(connectionId: string, body: { templateId?: string; templateName?: string; templateLanguage?: string }) {
    const where = body.templateId ? eq(messageTemplates.id, body.templateId)
      : body.templateName ? and(eq(messageTemplates.name, body.templateName), eq(messageTemplates.status, 'APPROVED'), body.templateLanguage ? eq(messageTemplates.language, body.templateLanguage) : undefined)
      : null;
    if (!where) throw badRequest('templateId or templateName is required');
    const [t] = await db.select().from(messageTemplates).where(and(where, eq(messageTemplates.connectionId, connectionId), isNull(messageTemplates.deletedAt))).orderBy(messageTemplates.language).limit(1);
    if (!t) throw notFound('Template (for this connection)');
    if (t.status !== 'APPROVED') throw badRequest(`Template ${t.name} is ${t.status}, not APPROVED`);
    return t;
  }
  async function resolveAudience(body: { audience?: Audience; batchLabel?: string }): Promise<Audience> {
    if (body.audience) {
      if (body.audience.type === 'batch') {
        const [b] = await db.select({ id: batches.id }).from(batches).where(eq(batches.id, body.audience.batchId)).limit(1);
        if (!b) throw notFound('Batch');
      }
      if (body.audience.type === 'filter') {
        const where = filterNode.safeParse(body.audience.filter['where']);
        if (!where.success) throw badRequest('audience.filter.where must be a contact filter', { issues: where.error.issues });
        resolveTarget({ where: where.data }, await customFieldRegistry(app).load());
      }
      // Compiles the definition now so a bad filter fails on create, not in the worker.
      if (body.audience.type === 'audience') buildAudience(body.audience.audience, await customFieldRegistry(app).load());
      return body.audience;
    }
    if (body.batchLabel) {
      const [b] = await db.select({ id: batches.id }).from(batches).where(eq(batches.label, body.batchLabel)).limit(1);
      if (!b) throw notFound(`Batch '${body.batchLabel}'`);
      return { type: 'batch', batchId: b.id };
    }
    throw badRequest('audience or batchLabel is required');
  }

  function scheduleCheck(scheduleType: string, scheduledAt: Date | null | undefined) {
    if (scheduleType === 'scheduled' && !scheduledAt) throw badRequest('scheduledAt is required for scheduled campaigns');
  }

  async function create(body: CreateCampaignBody, req: FastifyRequest, idempotencyKey?: string): Promise<CampaignRow> {
    const apiKeyId = req.auth?.kind === 'api_key' ? req.auth.id : null;
    if (idempotencyKey && apiKeyId) {
      const [existing] = await db.select().from(campaigns).where(and(eq(campaigns.apiKeyId, apiKeyId), eq(campaigns.idempotencyKey, idempotencyKey))).limit(1);
      if (existing) return existing;
    }
    const conn = await resolveConnection(body);
    const tpl = await resolveTemplate(conn.id, body);
    const audience = await resolveAudience(body);
    const params: CampaignParams = { bodyParams: body.bodyParams, headerParam: body.headerParam ?? null, buttonParams: body.buttonParams };
    validateParams(templateShape(tpl), params);
    scheduleCheck(body.scheduleType, body.scheduledAt);
    const [dupe] = await db.select({ id: campaigns.id }).from(campaigns).where(eq(campaigns.name, body.name)).limit(1);
    if (dupe) throw conflict('campaign_name_exists', `A campaign named '${body.name}' already exists`);
    const [c] = await db.insert(campaigns).values({
      id: newId(), name: body.name, connectionId: conn.id, templateId: tpl.id, templateSnapshot: templateSnapshot(tpl),
      bodyParams: body.bodyParams, headerParam: body.headerParam ?? null, buttonParams: body.buttonParams, ...splitAudience(audience),
      scheduleType: body.scheduleType, scheduledAt: body.scheduleType === 'scheduled' ? body.scheduledAt ?? null : null,
      source: apiKeyId ? 'api' : 'ui', apiKeyId, idempotencyKey: apiKeyId ? idempotencyKey ?? null : null,
      createdBy: req.auth?.kind === 'user' ? req.auth.id : null,
    }).returning();
    await audit(db, req, { action: 'campaign.create', entityType: 'campaign', entityId: c!.id, changes: { after: { name: body.name, connection: conn.name, template: tpl.name, audience: audience.type } } });
    return c!;
  }

  async function update(id: string, body: PatchCampaignBody, req: FastifyRequest): Promise<CampaignRow> {
    const cur = await getRow(id);
    if (!EDITABLE.has(cur.status)) throw conflict('campaign_not_editable', `Campaign is ${cur.status}; only draft or scheduled campaigns can be edited`);
    const tpl = await resolveTemplate(cur.connectionId, { templateId: body.templateId ?? cur.templateId ?? undefined });
    const params: CampaignParams = { bodyParams: body.bodyParams ?? campaignParams(cur).bodyParams, headerParam: body.headerParam === undefined ? campaignParams(cur).headerParam : body.headerParam, buttonParams: body.buttonParams ?? campaignParams(cur).buttonParams };
    validateParams(templateShape(tpl), params);
    const scheduleType = body.scheduleType ?? cur.scheduleType;
    const scheduledAt = body.scheduledAt === undefined ? cur.scheduledAt : body.scheduledAt;
    scheduleCheck(scheduleType, scheduledAt);
    if (body.name && body.name !== cur.name) {
      const [dupe] = await db.select({ id: campaigns.id }).from(campaigns).where(eq(campaigns.name, body.name)).limit(1);
      if (dupe) throw conflict('campaign_name_exists', `A campaign named '${body.name}' already exists`);
    }
    const [c] = await db.update(campaigns).set({
      ...(body.name ? { name: body.name } : {}), templateId: tpl.id, templateSnapshot: templateSnapshot(tpl),
      bodyParams: params.bodyParams, headerParam: params.headerParam ?? null, buttonParams: params.buttonParams ?? [],
      scheduleType, scheduledAt: scheduleType === 'scheduled' ? scheduledAt : null,
      ...(body.audience ? splitAudience(body.audience) : {}),
    }).where(eq(campaigns.id, cur.id)).returning();
    if (cur.status === 'scheduled') {
      const future = scheduleType === 'scheduled' && scheduledAt && scheduledAt.getTime() > Date.now() ? scheduledAt : null;
      if (!future) await db.update(campaigns).set({ status: 'queued' }).where(eq(campaigns.id, cur.id));
      await armCampaign(app, c!, future);
    }
    await audit(db, req, { action: 'campaign.update', entityType: 'campaign', entityId: cur.id, changes: { after: body as Record<string, unknown> } });
    return c!;
  }

  async function list(q: z.infer<typeof listCampaignsQuery>) {
    const cur = decodeCursor<{ t: string; i: string }>(q.cursor);
    const where: (SQL | undefined)[] = [
      q.status ? eq(campaigns.status, q.status) : undefined,
      q.connectionId ? eq(campaigns.connectionId, q.connectionId) : undefined,
      q.q ? ilike(campaigns.name, `%${q.q}%`) : undefined,
      cur ? or(lt(campaigns.createdAt, new Date(cur.t)), and(eq(campaigns.createdAt, new Date(cur.t)), lt(campaigns.id, cur.i))) : undefined,
    ];
    const rows = await joined().where(and(...where)).orderBy(desc(campaigns.createdAt), desc(campaigns.id)).limit(q.limit + 1);
    const hasMore = rows.length > q.limit;
    const data = rows.slice(0, q.limit).map((r) => toCampaignDto(r.c, r));
    const last = data.at(-1);
    return { data, pageInfo: { hasMore, nextCursor: hasMore && last ? encodeCursor({ t: last.createdAt.toISOString(), i: last.id }) : null } };
  }

  async function recipients(id: string, q: z.infer<typeof recipientsQuery>) {
    await getRow(id);
    const cur = decodeCursor<{ i: number }>(q.cursor);
    const rows = await db.select().from(campaignRecipients).where(and(
      eq(campaignRecipients.campaignId, id),
      q.status ? eq(campaignRecipients.status, q.status) : undefined,
      q.error_code !== undefined ? and(eq(campaignRecipients.status, 'failed'), eq(campaignRecipients.errorCode, q.error_code)) : undefined,
      cur ? gt(campaignRecipients.id, cur.i) : undefined,
    )).orderBy(campaignRecipients.id).limit(q.limit + 1);
    const hasMore = rows.length > q.limit;
    const data = rows.slice(0, q.limit);
    const last = data.at(-1);
    return { data, pageInfo: { hasMore, nextCursor: hasMore && last ? encodeCursor({ i: last.id }) : null } };
  }

  async function errors(id: string) {
    await getRow(id);
    const rows = await db.select({
      errorCode: campaignRecipients.errorCode, errorTitle: campaignRecipients.errorTitle, count: sql<number>`count(*)::int`, sample: sql<string | null>`min(${campaignRecipients.errorDetail})`,
    }).from(campaignRecipients).where(and(eq(campaignRecipients.campaignId, id), eq(campaignRecipients.status, 'failed')))
      .groupBy(campaignRecipients.errorCode, campaignRecipients.errorTitle).orderBy(desc(sql`count(*)`));
    return rows;
  }

  async function remove(id: string, req: FastifyRequest) {
    const cur = await getRow(id);
    if (!TERMINAL.has(cur.status)) throw conflict('campaign_active', `Campaign is ${cur.status}; only draft, completed or cancelled campaigns can be deleted`);
    await db.delete(campaigns).where(eq(campaigns.id, cur.id));
    await audit(db, req, { action: 'campaign.delete', entityType: 'campaign', entityId: cur.id, changes: { before: { name: cur.name, status: cur.status } } });
  }

  async function statsSnapshot(id: string) {
    const [r] = await db.select({ status: campaigns.status, stats: campaignStats }).from(campaigns).leftJoin(campaignStats, eq(campaignStats.campaignId, campaigns.id)).where(eq(campaigns.id, id)).limit(1);
    if (!r) return null;
    const s = r.stats;
    return { status: r.status, stats: s ? { total: s.total, queued: s.queued, sending: s.sending, sent: s.sent, delivered: s.delivered, read: s.read, failed: s.failed, skipped: s.skipped, cancelled: s.cancelled, firstSentAt: s.firstSentAt, lastEventAt: s.lastEventAt } : emptyStats() };
  }

  return { getRow, get, getByName, create, update, list, recipients, errors, remove, statsSnapshot, resolveTemplate };
}
export type CampaignsService = ReturnType<typeof campaignsService>;
