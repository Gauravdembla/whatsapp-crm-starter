import { and, eq, isNull, sql } from 'drizzle-orm';
import { campaigns, mediaAssets, whatsappConnections } from '@aoe/db';
import type { FastifyInstance } from 'fastify';
import { createHash } from 'node:crypto';
import { registerJob } from './registry.js';
import { QUEUES } from '../plugins/boss.js';
import { MESSAGING_QUEUE_OPTIONS, enqueueFinalize, enqueuePump } from '../lib/messaging-queues.js';
import { TokenBucket, buildTemplateMessage, classifySendError, providerFor, runPool, type MergeContext, type ProviderError, type WhatsAppProvider } from '../lib/whatsapp/index.js';
import type { TemplateShape } from '../lib/whatsapp/payload.js';
import { campaignParams, type CampaignRow } from '../modules/campaigns/service.js';
import { pgArray } from '../lib/sql.js';

const BATCH = 300;
const RATE_RETRIES = 2;
const MAX_ATTEMPTS = 4;
const DEFAULT_BUDGET_MS = 150_000;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

interface Claimed { id: number; campaign_id: string; contact_id: string | null; phone_e164: string; name: string | null; email: string | null; merge_context: Record<string, unknown> | null; attempts: number }
type Outcome =
  | { kind: 'sent'; wamid: string; queueId: string | null }
  | { kind: 'failed'; code: number; title: string; detail: string }
  | { kind: 'requeue' }
  | { kind: 'connection_error'; reason: string }
  | { kind: 'template_error'; reason: string }
  | { kind: 'connection_pause'; minutes: number; reason: string };

export interface PumpResult { claimed: number; sent: number; failed: number; requeued: number; halted: string | null }

async function claim(app: FastifyInstance, connectionId: string, limit: number): Promise<Claimed[]> {
  const r = await app.db.execute(sql`
    with c as (
      select r.id from campaign_recipients r join campaigns cp on cp.id = r.campaign_id
      where cp.connection_id = ${connectionId} and cp.status = 'running' and r.status = 'queued'
      order by r.campaign_id, r.id limit ${limit} for update of r skip locked
    )
    update campaign_recipients r set status = 'sending', claimed_at = now(), attempts = attempts + 1
    from c where r.id = c.id
    returning r.id, r.campaign_id, r.contact_id, r.phone_e164, r.name, r.email, r.merge_context, r.attempts`);
  return r.rows as unknown as Claimed[];
}

const todayIst = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);

async function sentToday(app: FastifyInstance, connectionId: string): Promise<number> {
  const r = await app.db.execute(sql`select sent from connection_daily_counts where connection_id = ${connectionId} and day = ${todayIst()}::date`);
  return Number((r.rows[0] as { sent?: number } | undefined)?.sent ?? 0);
}
const bumpDaily = (app: FastifyInstance, connectionId: string, n: number) => app.db.execute(sql`
  insert into connection_daily_counts (connection_id, day, sent) values (${connectionId}, ${todayIst()}::date, ${n})
  on conflict (connection_id, day) do update set sent = connection_daily_counts.sent + excluded.sent, updated_at = now()`);

const sha256hex = (s: string) => createHash('sha256').update(s).digest('hex');

async function mediaIdFor(app: FastifyInstance, connectionId: string, c: CampaignRow): Promise<string | null> {
  const h = c.headerParam as { kind?: string; link?: string; mediaId?: string } | null;
  if (!h || h.kind === 'text') return null;
  if (h.mediaId) return h.mediaId;
  if (!h.link) return null;
  const [m] = await app.db.select({ id: mediaAssets.metaMediaId, expiresAt: mediaAssets.expiresAt }).from(mediaAssets)
    .where(and(eq(mediaAssets.connectionId, connectionId), eq(mediaAssets.sha256, sha256hex(h.link)))).limit(1);
  return m?.id && (!m.expiresAt || m.expiresAt > new Date()) ? m.id : null;
}

function mergeContext(r: Claimed): MergeContext {
  const mc = r.merge_context ?? {};
  return { contact: { name: r.name, email: r.email, phone: r.phone_e164, cf: (mc['cf'] as Record<string, unknown> | undefined) ?? {} }, batch: (mc['batch'] as { label?: string } | undefined) ?? null };
}

function outcomeOf(err: ProviderError, attempts: number): Outcome {
  const a = classifySendError(err);
  switch (a.kind) {
    case 'rate_limited': return { kind: 'requeue' };
    case 'connection_error': return a;
    case 'template_error': return a;
    case 'connection_pause': return a;
    case 'transient': return attempts < MAX_ATTEMPTS ? { kind: 'requeue' } : { kind: 'failed', code: err.code, title: err.title || 'network_error', detail: err.message };
    case 'failed': return { kind: 'failed', code: err.code, title: err.title, detail: [err.message, err.details].filter(Boolean).join(' — ') };
  }
}

interface SendCtx { provider: WhatsAppProvider; bucket: TokenBucket; halted: () => boolean; shape: TemplateShape; campaign: CampaignRow; mediaId: string | null }

/** One recipient: rate-limited send with in-place backoff for 429-class errors (≤2 retries), then classified outcome. */
async function sendOne(ctx: SendCtx, r: Claimed): Promise<Outcome> {
  const msg = buildTemplateMessage(r.phone_e164, ctx.shape, campaignParams(ctx.campaign), mergeContext(r), ctx.mediaId);
  for (let attempt = 0; ; attempt++) {
    if (ctx.halted()) return { kind: 'requeue' };
    await ctx.bucket.take();
    const res = await ctx.provider.sendTemplate(msg);
    if (res.ok) return { kind: 'sent', wamid: res.wamid, queueId: res.queueId ?? null };
    if (classifySendError(res.error).kind === 'rate_limited' && attempt < RATE_RETRIES) { await sleep(1200 * (attempt + 1)); continue; }
    return outcomeOf(res.error, r.attempts);
  }
}

async function applyOutcomes(app: FastifyInstance, connectionId: string, rows: Claimed[], outcomes: Outcome[]): Promise<{ sent: number; failed: number; requeued: number; halted: string | null }> {
  const sent: { id: number; wamid: string; queueId: string | null }[] = [], failed: { id: number; code: number; title: string; detail: string }[] = [], requeue: number[] = [];
  const pauseCampaigns = new Map<string, string>();
  let halted: string | null = null, connUpdate: Record<string, unknown> | null = null;
  rows.forEach((r, i) => {
    const o = outcomes[i]!;
    if (o.kind === 'sent') sent.push({ id: r.id, wamid: o.wamid, queueId: o.queueId });
    else if (o.kind === 'failed') failed.push({ id: r.id, ...o });
    else {
      requeue.push(r.id);
      if (o.kind === 'template_error') pauseCampaigns.set(r.campaign_id, o.reason);
      else if (o.kind === 'connection_error') { halted = o.reason; connUpdate = { status: 'error', lastError: o.reason }; }
      else if (o.kind === 'connection_pause') { halted = o.reason; connUpdate = { status: 'paused', pausedUntil: new Date(Date.now() + o.minutes * 60_000), lastError: o.reason }; }
    }
  });
  if (sent.length) await app.db.execute(sql`
    update campaign_recipients r set status = 'sent', wamid = v.wamid, provider_ref = v.queue_id, sent_at = now(), last_event_at = now(), error_code = null, error_title = null, error_detail = null
    from unnest(${pgArray(sent.map((s) => s.id))}::bigint[], ${pgArray(sent.map((s) => s.wamid))}::text[], ${pgArray(sent.map((s) => s.queueId))}::text[]) as v(id, wamid, queue_id) where r.id = v.id and r.status = 'sending'`);
  if (failed.length) await app.db.execute(sql`
    update campaign_recipients r set status = 'failed', failed_at = now(), last_event_at = now(), error_code = v.code, error_title = v.title, error_detail = v.detail
    from unnest(${pgArray(failed.map((f) => f.id))}::bigint[], ${pgArray(failed.map((f) => f.code))}::int[], ${pgArray(failed.map((f) => f.title))}::text[], ${pgArray(failed.map((f) => f.detail))}::text[]) as v(id, code, title, detail)
    where r.id = v.id and r.status = 'sending'`);
  if (requeue.length) await app.db.execute(sql`update campaign_recipients set status = 'queued', claimed_at = null where id = any(${pgArray(requeue)}::bigint[]) and status = 'sending'`);
  if (sent.length) await bumpDaily(app, connectionId, sent.length);
  for (const [campaignId, reason] of pauseCampaigns) {
    await app.db.update(campaigns).set({ status: 'paused', pauseReason: `template_error: ${reason}` }).where(and(eq(campaigns.id, campaignId), eq(campaigns.status, 'running')));
  }
  if (connUpdate) {
    await app.db.update(whatsappConnections).set(connUpdate).where(eq(whatsappConnections.id, connectionId));
    if ((connUpdate as { status: string }).status === 'error') {
      await app.db.update(campaigns).set({ status: 'paused', pauseReason: `connection_error: ${halted}` }).where(and(eq(campaigns.connectionId, connectionId), eq(campaigns.status, 'running')));
    }
  }
  return { sent: sent.length, failed: failed.length, requeued: requeue.length, halted };
}

async function hasQueued(app: FastifyInstance, connectionId: string): Promise<boolean> {
  const r = await app.db.execute(sql`select 1 from campaign_recipients r join campaigns cp on cp.id = r.campaign_id
    where cp.connection_id = ${connectionId} and cp.status = 'running' and r.status = 'queued' limit 1`);
  return r.rows.length > 0;
}

async function finalizeIdle(app: FastifyInstance, connectionId: string) {
  const rows = await app.db.execute(sql`select c.id from campaigns c left join campaign_stats s on s.campaign_id = c.id
    where c.connection_id = ${connectionId} and c.status = 'running' and coalesce(s.queued, 0) = 0 and coalesce(s.sending, 0) = 0`);
  for (const row of rows.rows as { id: string }[]) await enqueueFinalize(app, row.id);
}

/**
 * Drains queued recipients of running campaigns on one connection: claims ≤300 at a time (FOR UPDATE SKIP LOCKED → sending),
 * sends under the connection's token bucket + concurrency, applies outcomes in bulk, re-enqueues itself while work remains
 * and enqueues campaign.finalize for campaigns that have nothing left.
 */
export async function pumpConnection(app: FastifyInstance, connectionId: string, budgetMs = DEFAULT_BUDGET_MS): Promise<PumpResult> {
  const result: PumpResult = { claimed: 0, sent: 0, failed: 0, requeued: 0, halted: null };
  const [conn] = await app.db.select().from(whatsappConnections).where(and(eq(whatsappConnections.id, connectionId), isNull(whatsappConnections.deletedAt))).limit(1);
  if (!conn || conn.status !== 'active' || (conn.pausedUntil && conn.pausedUntil > new Date())) { result.halted = conn ? `connection_${conn.status}` : 'connection_missing'; return result; }
  let remaining = conn.dailyLimit ? conn.dailyLimit - (await sentToday(app, connectionId)) : Number.POSITIVE_INFINITY;
  if (remaining <= 0) { result.halted = 'daily_limit'; app.log.warn({ connectionId }, 'pump: daily limit reached'); return result; }

  const provider = providerFor(app, conn);
  const bucket = new TokenBucket(conn.ratePerSec);
  const campaignCache = new Map<string, { campaign: CampaignRow; shape: TemplateShape; mediaId: string | null }>();
  const deadline = Date.now() + budgetMs;
  let halted: string | null = null;

  while (Date.now() < deadline && remaining > 0) {
    const rows = await claim(app, connectionId, Math.min(BATCH, remaining));
    if (!rows.length) break;
    result.claimed += rows.length;
    for (const id of new Set(rows.map((r) => r.campaign_id))) {
      if (campaignCache.has(id)) continue;
      const [c] = await app.db.select().from(campaigns).where(eq(campaigns.id, id)).limit(1);
      if (c) campaignCache.set(id, { campaign: c, shape: c.templateSnapshot as unknown as TemplateShape, mediaId: await mediaIdFor(app, connectionId, c) });
    }
    const settled = await runPool(rows, conn.sendConcurrency, async (r) => {
      const cc = campaignCache.get(r.campaign_id);
      if (!cc?.campaign.templateSnapshot) return { kind: 'failed', code: 0, title: 'no_template', detail: 'Campaign has no template snapshot' } as Outcome;
      return sendOne({ provider, bucket, halted: () => halted !== null, shape: cc.shape, campaign: cc.campaign, mediaId: cc.mediaId }, r);
    });
    const outcomes = settled.map((s): Outcome => (s.status === 'fulfilled' ? s.value : { kind: 'requeue' }));
    halted = outcomes.find((o) => o.kind === 'connection_error' || o.kind === 'connection_pause')?.kind ?? halted;
    const applied = await applyOutcomes(app, connectionId, rows, outcomes);
    result.sent += applied.sent; result.failed += applied.failed; result.requeued += applied.requeued;
    remaining -= applied.sent;
    if (applied.halted) { result.halted = applied.halted; return result; }
    if (rows.length < BATCH && applied.requeued === 0) break;
  }

  if (remaining <= 0) { result.halted = 'daily_limit'; return result; }
  if (await hasQueued(app, connectionId)) await enqueuePump(app, connectionId, result.requeued > 0 && result.sent === 0 ? 5 : 0);
  else await finalizeIdle(app, connectionId);
  return result;
}

registerJob<{ connectionId: string }>({
  queue: QUEUES.connectionPump, options: MESSAGING_QUEUE_OPTIONS[QUEUES.connectionPump],
  workOptions: { pollingIntervalSeconds: 1, localConcurrency: 48 },
  async handler(app, jobs) {
    for (const j of jobs) {
      const r = await pumpConnection(app, j.data.connectionId);
      app.log.info({ connectionId: j.data.connectionId, ...r }, 'connection.pump');
    }
  },
});
