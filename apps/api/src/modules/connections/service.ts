import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, asc, eq, ilike, isNull, or, sql } from 'drizzle-orm';
import { messageTemplates, whatsappConnections } from '@aoe/db';
import type { z } from 'zod';
import { newId } from '../../lib/ids.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { enqueueTrackedJob } from '../../lib/jobs.js';
import { QUEUES } from '../../plugins/boss.js';
import { providerFor } from '../../lib/whatsapp/index.js';
import type { ConnectionDto, ConnectionUsageDto, createConnectionBody, patchConnectionBody } from './schemas.js';

type Row = typeof whatsappConnections.$inferSelect;
type CreateBody = z.infer<typeof createConnectionBody>;
type PatchBody = z.infer<typeof patchConnectionBody>;

/**
 * wa.team contractually caps us at 6 messages a second per sender, so anything above that is
 * rejected rather than clamped: exceeding it does not send faster, it gets the sender throttled.
 * Meta Cloud has no equivalent contractual ceiling here and keeps the schema's own bound, since its
 * real throughput depends on the number's messaging tier.
 */
const PROVIDER_MAX_RATE: Partial<Record<Row['provider'], number>> = { wateam: 6 };

/** Only campaigns that actually reached a sender count as "used"; drafts and cancellations never sent anything. */
const USAGE_STATUSES = ['running', 'paused', 'completed'] as const;
const USAGE_WINDOW_DAYS = 90;
const DAY_MS = 86_400_000;

interface UsageRow {
  [key: string]: unknown;
  connection_id: string; name: string; provider: Row['provider']; status: Row['status'];
  campaign_count: number; messages_sent: number; messages_failed: number;
  /** Epoch millis as text: `db.execute` hands raw timestamps back as unparsed strings. */
  last_used_ms: string | null; last_campaign_id: string | null; last_campaign_name: string | null;
}

/** `%` and `_` typed into the search box are literal characters, not wildcards. */
const likeContains = (term: string) => `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

function searchFilter(term: string | undefined) {
  const t = term?.trim();
  if (!t) return undefined;
  const pattern = likeContains(t);
  return or(
    ilike(whatsappConnections.name, pattern),
    ilike(whatsappConnections.phoneNumberId, pattern),
    ilike(whatsappConnections.wabaId, pattern),
  );
}

function checkRate(provider: Row['provider'], ratePerSec: number | undefined): void {
  const max = PROVIDER_MAX_RATE[provider];
  if (max !== undefined && ratePerSec !== undefined && ratePerSec > max) {
    throw badRequest(`ratePerSec for a ${provider} connection cannot exceed ${max} messages per second`, { provider, max });
  }
}

export function toConnectionDto(c: Row, tokenLast4: string | null): ConnectionDto {
  return {
    id: c.id, name: c.name, provider: c.provider, metaAppId: c.metaAppId, phoneNumberId: c.phoneNumberId, wabaId: c.wabaId, displayPhone: c.displayPhone,
    businessManagerId: c.businessManagerId, graphVersion: c.graphVersion, apiBaseUrl: c.apiBaseUrl, hasToken: c.accessTokenEnc.length > 0,
    tokenLast4, hasCrmApiKey: !!c.crmApiKeyEnc, ratePerSec: c.ratePerSec, sendConcurrency: c.sendConcurrency, dailyLimit: c.dailyLimit,
    messagingTier: c.messagingTier, qualityRating: c.qualityRating, nameStatus: c.nameStatus, status: c.status, pausedUntil: c.pausedUntil,
    lastError: c.lastError, lastHealthAt: c.lastHealthAt, templatesSyncedAt: c.templatesSyncedAt, templatesSyncError: c.templatesSyncError, templatesSyncFailedAt: c.templatesSyncFailedAt, createdAt: c.createdAt, updatedAt: c.updatedAt,
  };
}

export function connectionsService(app: FastifyInstance) {
  const db = app.db;
  const last4 = (c: Row) => { try { return app.cipher.decrypt(c.accessTokenEnc).slice(-4); } catch { return null; } };
  const dto = (c: Row) => toConnectionDto(c, last4(c));

  async function getRow(id: string): Promise<Row> {
    const [c] = await db.select().from(whatsappConnections).where(and(eq(whatsappConnections.id, id), isNull(whatsappConnections.deletedAt))).limit(1);
    if (!c) throw notFound('Connection');
    return c;
  }

  return {
    getRow,
    dto,
    async list(q: { provider?: Row['provider']; q?: string } = {}) {
      const rows = await db.select().from(whatsappConnections)
        .where(and(
          isNull(whatsappConnections.deletedAt),
          q.provider ? eq(whatsappConnections.provider, q.provider) : undefined,
          searchFilter(q.q),
        ))
        .orderBy(asc(whatsappConnections.name));
      return rows.map(dto);
    },

    /**
     * One row per sender showing how heavily it has been used, so numbers can be rotated instead of
     * repeated. Counters are windowed (90 days by default); `lastUsedAt` stays all-time so a number
     * that has been resting longer than the window still shows when it last ran.
     */
    async usage(since?: Date): Promise<ConnectionUsageDto[]> {
      const from = since ?? new Date(Date.now() - USAGE_WINDOW_DAYS * DAY_MS);
      const statuses = sql.join(USAGE_STATUSES.map((s) => sql`${s}`), sql`, `);
      const r = await db.execute<UsageRow>(sql`
        select c.id as connection_id, c.name, c.provider, c.status,
               last.id as last_campaign_id, last.name as last_campaign_name,
               (extract(epoch from last.started_at) * 1000)::bigint as last_used_ms,
               count(ran.id)::int as campaign_count,
               coalesce(sum(st.sent), 0)::int as messages_sent,
               coalesce(sum(st.failed), 0)::int as messages_failed
          from whatsapp_connections c
          left join lateral (
            select p.id, p.name, p.started_at from campaigns p
             where p.connection_id = c.id and p.status in (${statuses}) and p.started_at is not null
             order by p.started_at desc limit 1
          ) last on true
          left join campaigns ran on ran.connection_id = c.id and ran.status in (${statuses})
               and ran.started_at is not null and ran.started_at >= ${from}
          left join campaign_stats st on st.campaign_id = ran.id
         where c.deleted_at is null
         group by c.id, c.name, c.provider, c.status, last.id, last.name, last.started_at
         order by last.started_at asc nulls first, c.name asc`);
      const now = Date.now();
      return r.rows.map((u) => ({
        connectionId: u.connection_id, name: u.name, provider: u.provider, status: u.status,
        campaignCount: u.campaign_count, messagesSent: u.messages_sent, messagesFailed: u.messages_failed,
        lastUsedAt: u.last_used_ms === null ? null : new Date(Number(u.last_used_ms)),
        lastCampaignId: u.last_campaign_id, lastCampaignName: u.last_campaign_name,
        daysSinceLastUse: u.last_used_ms === null ? null : Math.max(0, Math.floor((now - Number(u.last_used_ms)) / DAY_MS)),
      }));
    },
    async get(id: string) { return dto(await getRow(id)); },

    async create(body: CreateBody, req: FastifyRequest) {
      if (body.provider === 'wateam' && !body.apiBaseUrl) throw badRequest('apiBaseUrl is required for wateam connections');
      checkRate(body.provider, body.ratePerSec);
      const [dupe] = await db.select({ id: whatsappConnections.id }).from(whatsappConnections)
        .where(and(isNull(whatsappConnections.deletedAt), sql`(${whatsappConnections.name} = ${body.name} or ${whatsappConnections.phoneNumberId} = ${body.phoneNumberId})`)).limit(1);
      if (dupe) throw conflict('connection_exists', 'A connection with this name or phone number id already exists');
      const [c] = await db.insert(whatsappConnections).values({
        id: newId(), name: body.name, provider: body.provider, metaAppId: body.metaAppId ?? null, phoneNumberId: body.phoneNumberId, wabaId: body.wabaId ?? null,
        businessManagerId: body.businessManagerId ?? null, graphVersion: body.graphVersion ?? app.config.META_GRAPH_VERSION, apiBaseUrl: body.apiBaseUrl ?? null,
        accessTokenEnc: app.cipher.encrypt(body.accessToken), crmApiKeyEnc: body.crmApiKey ? app.cipher.encrypt(body.crmApiKey) : null,
        ratePerSec: body.ratePerSec ?? app.config.SEND_DEFAULT_RATE_PER_SEC, sendConcurrency: body.sendConcurrency ?? app.config.SEND_DEFAULT_CONCURRENCY,
        dailyLimit: body.dailyLimit ?? null, createdBy: req.auth?.kind === 'user' ? req.auth.id : null,
      }).returning();
      await audit(db, req, { action: 'connection.create', entityType: 'connection', entityId: c!.id, changes: { after: { name: body.name, provider: body.provider, phoneNumberId: body.phoneNumberId } } });
      return dto(c!);
    },

    async update(id: string, body: PatchBody, req: FastifyRequest) {
      const cur = await getRow(id);
      checkRate(cur.provider, body.ratePerSec);
      const { accessToken, crmApiKey, status, ...rest } = body;
      const [c] = await db.update(whatsappConnections).set({
        ...rest,
        ...(accessToken ? { accessTokenEnc: app.cipher.encrypt(accessToken), lastError: null } : {}),
        ...(crmApiKey !== undefined ? { crmApiKeyEnc: crmApiKey ? app.cipher.encrypt(crmApiKey) : null } : {}),
        ...(status ? { status, pausedUntil: null, ...(status === 'active' ? { lastError: null } : {}) } : {}),
      }).where(eq(whatsappConnections.id, cur.id)).returning();
      await audit(db, req, { action: 'connection.update', entityType: 'connection', entityId: cur.id, changes: { after: { ...rest, tokenChanged: !!accessToken, status } } });
      return dto(c!);
    },

    async softDelete(id: string, req: FastifyRequest) {
      const cur = await getRow(id);
      await db.update(whatsappConnections).set({ deletedAt: new Date(), status: 'paused' }).where(eq(whatsappConnections.id, cur.id));
      await audit(db, req, { action: 'connection.delete', entityType: 'connection', entityId: cur.id });
    },

    /** Calls the provider's phone-number endpoint and stores quality/tier; sets status=error on auth failure. */
    async test(id: string) {
      const cur = await getRow(id);
      const r = await providerFor(app, cur).getPhoneNumberHealth();
      if (!r.ok) {
        const authFailure = r.error.code === 190 || r.error.httpStatus === 401;
        await db.update(whatsappConnections).set({ lastError: `${r.error.code}: ${r.error.message}`, lastHealthAt: new Date(), ...(authFailure ? { status: 'error' } : {}) }).where(eq(whatsappConnections.id, cur.id));
        return { ok: false as const, error: r.error, connection: dto(await getRow(id)) };
      }
      const h = r.health;
      const [c] = await db.update(whatsappConnections).set({
        qualityRating: h.qualityRating ?? null, messagingTier: h.messagingTier ?? null, nameStatus: h.nameStatus ?? null,
        displayPhone: h.displayPhone ?? cur.displayPhone, lastHealthAt: new Date(), lastError: null,
        ...(cur.status === 'error' ? { status: 'active' as const } : {}),
      }).where(eq(whatsappConnections.id, cur.id)).returning();
      return { ok: true as const, health: h, connection: dto(c!) };
    },

    async enqueueTemplateSync(id: string, req: FastifyRequest) {
      const cur = await getRow(id);
      if (!cur.wabaId) throw badRequest('Connection has no WABA id; templates cannot be synced');
      return enqueueTrackedJob(app, QUEUES.templatesSync, { connectionId: cur.id }, { createdBy: req.auth?.kind === 'user' ? req.auth.id : null });
    },

    async listTemplates(id: string, q: { status?: string; q?: string }) {
      await getRow(id);
      return db.select().from(messageTemplates).where(and(
        eq(messageTemplates.connectionId, id), isNull(messageTemplates.deletedAt),
        q.status ? eq(messageTemplates.status, q.status.toUpperCase()) : undefined,
        q.q ? ilike(messageTemplates.name, `%${q.q}%`) : undefined,
      )).orderBy(asc(messageTemplates.name), asc(messageTemplates.language));
    },

    async getTemplate(id: string) {
      const [t] = await db.select().from(messageTemplates).where(and(eq(messageTemplates.id, id), isNull(messageTemplates.deletedAt))).limit(1);
      if (!t) throw notFound('Template');
      return t;
    },
  };
}
