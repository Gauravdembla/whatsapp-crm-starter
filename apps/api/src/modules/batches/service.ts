import { BATCH_LABEL_END, batchLabel, istDateLabel } from '@aoe/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, asc, desc, eq, ilike, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { batchMembers, batchRuns, batches, whatsappConnections } from '@aoe/db';
import type { z } from 'zod';
import { newId } from '../../lib/ids.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { decodeCursor, encodeCursor } from '../../lib/cursor.js';
import { enqueueTrackedJob } from '../../lib/jobs.js';
import { pgArray } from '../../lib/sql.js';
import { QUEUES } from '../../plugins/boss.js';
import { sendJob } from '../../lib/messaging-queues.js';
import { exportState, queuedExports, sheetUrl } from './export-state.js';
import { campaignsService } from '../campaigns/service.js';
import { campaignActions } from '../campaigns/actions.js';
import { audienceDefinition } from '../audience/schemas.js';
import { buildAudience } from '../audience/build.js';
import { customFieldRegistry } from '../custom-fields/registry.js';
import type { allocateBody, createCampaignsBody, createRunBody, listBatchesQuery } from './schemas.js';

export type RunRow = typeof batchRuns.$inferSelect;
export type BatchRow = typeof batches.$inferSelect;

/** Rows carry the audience as raw jsonb; the DTO carries the parsed definition. */
const runOut = (r: RunRow, queued: Set<string>) => {
  const parsed = r.audience ? audienceDefinition.safeParse(r.audience) : null;
  return { ...r, audience: parsed?.success ? parsed.data : null, exportState: exportState(r, queued.has(r.id)), sheetUrl: sheetUrl(r) };
};

export { batchLabel, istDateLabel };

export function batchesService(app: FastifyInstance) {
  const db = app.db;
  const userId = (req: FastifyRequest) => (req.auth?.kind === 'user' ? req.auth.id : null);

  async function getRun(id: string): Promise<RunRow> {
    const [r] = await db.select().from(batchRuns).where(eq(batchRuns.id, id)).limit(1);
    if (!r) throw notFound('Batch run');
    return r;
  }
  async function runBatches(runId: string) {
    return db.select({ b: batches, connectionName: whatsappConnections.name }).from(batches).leftJoin(whatsappConnections, eq(whatsappConnections.id, batches.connectionId))
      .where(eq(batches.runId, runId)).orderBy(asc(batches.seq));
  }
  async function detail(id: string) {
    const run = await getRun(id);
    const rows = await runBatches(id);
    const requested = run.requestedCount;
    return {
      ...runOut(run, await queuedExports(app, [run.id])), batches: rows.map((r) => ({ ...r.b, connectionName: r.connectionName })),
      progress: { requested, reserved: run.reservedCount, percent: requested ? Math.min(100, Math.round((run.reservedCount / requested) * 100)) : 100, batchCount: rows.length },
    };
  }

  /** Accepts the legacy `{count, batchSize}` shape and the audience definition; both end up as an audience. */
  async function createRun(body: z.infer<typeof createRunBody>, req: FastifyRequest) {
    const runLabel = istDateLabel();
    // The date stays on every label, so a new day never collides with yesterday's names.
    const suffix = body.labelSuffix ?? runLabel;
    const audience = body.audience ?? audienceDefinition.parse({ include: { allFresh: true }, limit: body.count });
    // With per-source quotas the shares themselves say how big the run is.
    const quotaTotal = (audience.include.leadSourceQuotas ?? []).reduce((sum, q) => sum + q.limit, 0);
    if (audience.topUp && !audience.limit) throw badRequest('Top up needs a total: say how many people in all');
    const count = audience.limit ?? body.count ?? (quotaTotal || undefined);
    if (!count) throw badRequest('Give the run a size: a count, `audience.limit`, or per-source quotas');
    audience.limit = count;
    // Validates the definition against the filter compiler before any row is written.
    buildAudience(audience, await customFieldRegistry(app).load());
    const n = Math.ceil(count / body.batchSize);
    if (n > 500) throw badRequest('Too many batches (max 500 per run)');
    const labels = Array.from({ length: n }, (_, i) => batchLabel(body.labelPrefix, i + 1, suffix, body.labelEnd ?? BATCH_LABEL_END));
    const taken = await db.select({ label: batches.label }).from(batches).where(inArray(batches.label, labels));
    if (taken.length) throw conflict('batch_label_exists', `An earlier run already used the batch name ${taken[0]!.label}. Change the label prefix or suffix (for example add -Eve) and start again.`, { labels: taken.map((t) => t.label) });
    const runId = newId();
    await db.transaction(async (tx) => {
      await tx.insert(batchRuns).values({ id: runId, kind: body.audience ? 'audience' : 'fresh', requestedCount: count, batchSize: body.batchSize, labelPrefix: body.labelPrefix ?? null, labelSuffix: suffix ?? null, runLabel, exportTarget: body.exportTarget, sheetTab: body.sheetTab ?? null, audience, createdBy: userId(req) });
      await tx.insert(batches).values(labels.map((label, i) => ({ id: newId(), runId, seq: i + 1, label })));
    });
    const jobId = await enqueueTrackedJob(app, QUEUES.batchReserve, { runId }, { createdBy: userId(req), total: count, singletonKey: `run:${runId}` });
    await db.update(batchRuns).set({ jobId }).where(eq(batchRuns.id, runId));
    await audit(db, req, { action: 'batch_run.create', entityType: 'batch_run', entityId: runId, changes: { after: { count, batchSize: body.batchSize, labels, audience } } });
    return detail(runId);
  }

  async function listRuns(q: { cursor?: string; limit: number }) {
    const c = decodeCursor<{ t: string; i: string }>(q.cursor);
    const rows = await db.select().from(batchRuns).where(c ? or(lt(batchRuns.createdAt, new Date(c.t)), and(eq(batchRuns.createdAt, new Date(c.t)), lt(batchRuns.id, c.i))) : undefined)
      .orderBy(desc(batchRuns.createdAt), desc(batchRuns.id)).limit(q.limit + 1);
    const page = rows.slice(0, q.limit);
    const queued = await queuedExports(app, page.map((r) => r.id));
    const hasMore = rows.length > q.limit; const data = page.map((r) => runOut(r, queued)); const last = data.at(-1);
    return { data, pageInfo: { hasMore, nextCursor: hasMore && last ? encodeCursor({ t: last.createdAt.toISOString(), i: last.id }) : null } };
  }

  async function allocate(id: string, body: z.infer<typeof allocateBody>, req: FastifyRequest) {
    const run = await getRun(id);
    if (run.status === 'reserving') throw conflict('run_not_ready', 'Batches are still being reserved');
    const rows = (await runBatches(id)).map((r) => r.b).filter((b) => b.memberCount > 0 && b.status !== 'campaigned');
    const active = await db.select({ id: whatsappConnections.id, name: whatsappConnections.name }).from(whatsappConnections)
      .where(and(isNull(whatsappConnections.deletedAt), eq(whatsappConnections.status, 'active'), body.connectionIds?.length ? inArray(whatsappConnections.id, body.connectionIds) : undefined))
      .orderBy(asc(whatsappConnections.name));
    if (!active.length) throw badRequest('No active connections available');
    const plan: { batchId: string; connectionId: string }[] = [];
    if (body.strategy === 'manual') {
      const byId = new Map(active.map((c) => [c.id, c]));
      for (const a of body.assignments ?? []) {
        if (!rows.some((b) => b.id === a.batchId)) throw badRequest(`Batch ${a.batchId} is not part of this run or already campaigned`);
        if (!byId.has(a.connectionId)) throw badRequest(`Connection ${a.connectionId} is not active`);
        plan.push(a);
      }
    } else rows.forEach((b, i) => plan.push({ batchId: b.id, connectionId: active[i % active.length]!.id }));
    await db.transaction(async (tx) => {
      for (const p of plan) await tx.update(batches).set({ connectionId: p.connectionId, status: 'assigned' }).where(eq(batches.id, p.batchId));
    });
    await audit(db, req, { action: 'batch_run.allocate', entityType: 'batch_run', entityId: id, changes: { after: { strategy: body.strategy, assigned: plan.length } } });
    return detail(id);
  }

  /** One submitted campaign per assigned batch, named `{label}-{connection.name}`. */
  async function createCampaigns(id: string, body: z.infer<typeof createCampaignsBody>, req: FastifyRequest) {
    await getRun(id);
    const rows = await runBatches(id);
    const todo = rows.filter((r) => r.b.connectionId && !r.b.campaignId && r.b.memberCount > 0);
    if (!todo.length) throw badRequest('No assigned batches without a campaign');
    const svc = campaignsService(app);
    const act = campaignActions(app, svc);
    const created: { batchId: string; campaignId: string; name: string }[] = [];
    for (const r of todo) {
      const name = `${r.b.label}-${r.connectionName ?? 'connection'}`;
      const c = await svc.create({
        name, connectionId: r.b.connectionId!, templateName: body.templateName, templateLanguage: body.templateLanguage, bodyParams: body.bodyParams,
        headerParam: body.headerParam ?? null, buttonParams: body.buttonParams, scheduleType: body.scheduleType, scheduledAt: body.scheduledAt ?? null,
        audience: { type: 'batch', batchId: r.b.id }, submit: false,
      }, req);
      await act.submit(c.id, req);
      await db.update(batches).set({ campaignId: c.id, status: 'campaigned' }).where(eq(batches.id, r.b.id));
      created.push({ batchId: r.b.id, campaignId: c.id, name });
    }
    await audit(db, req, { action: 'batch_run.create_campaigns', entityType: 'batch_run', entityId: id, changes: { after: { campaigns: created.length, template: body.templateName } } });
    return { run: await detail(id), campaigns: created };
  }

  async function listBatches(q: z.infer<typeof listBatchesQuery>) {
    const c = decodeCursor<{ t: string; i: string }>(q.cursor);
    const rows = await db.select({ b: batches, connectionName: whatsappConnections.name }).from(batches).leftJoin(whatsappConnections, eq(whatsappConnections.id, batches.connectionId))
      .where(and(
        q.status ? eq(batches.status, q.status) : undefined, q.runId ? eq(batches.runId, q.runId) : undefined, q.q ? ilike(batches.label, `%${q.q}%`) : undefined,
        c ? or(lt(batches.createdAt, new Date(c.t)), and(eq(batches.createdAt, new Date(c.t)), lt(batches.id, c.i))) : undefined,
      )).orderBy(desc(batches.createdAt), desc(batches.id)).limit(q.limit + 1);
    const hasMore = rows.length > q.limit; const data = rows.slice(0, q.limit).map((r) => ({ ...r.b, connectionName: r.connectionName })); const last = data.at(-1);
    return { data, pageInfo: { hasMore, nextCursor: hasMore && last ? encodeCursor({ t: last.createdAt.toISOString(), i: last.id }) : null } };
  }

  /** Materialises an imported CSV (label → members) as a run of kind `import`. */
  async function importRows(groups: Map<string, { phone: string; name: string | null; email: string | null }[]>, req: FastifyRequest) {
    if (!groups.size) throw badRequest('CSV contained no valid rows');
    const labels = [...groups.keys()];
    const taken = await db.select({ label: batches.label }).from(batches).where(inArray(batches.label, labels));
    if (taken.length) throw conflict('batch_label_exists', 'Batch labels already exist', { labels: taken.map((t) => t.label) });
    const runId = newId();
    let total = 0;
    await db.transaction(async (tx) => {
      await tx.insert(batchRuns).values({ id: runId, kind: 'import', batchSize: Math.max(...[...groups.values()].map((g) => g.length)), runLabel: istDateLabel(), status: 'ready', createdBy: userId(req) });
      let seq = 0;
      for (const [label, members] of groups) {
        const batchId = newId();
        await tx.insert(batches).values({ id: batchId, runId, seq: ++seq, label, memberCount: 0 });
        for (let i = 0; i < members.length; i += 5000) {
          const chunk = members.slice(i, i + 5000);
          const r = await tx.execute(sql`
            insert into batch_members (batch_id, contact_id, phone_e164, name, email)
            select ${batchId}, c.id, v.phone, coalesce(v.name, c.name), coalesce(v.email, c.email)
            from unnest(${pgArray(chunk.map((m) => m.phone))}::text[], ${pgArray(chunk.map((m) => m.name))}::text[], ${pgArray(chunk.map((m) => m.email))}::text[]) as v(phone, name, email)
            left join contacts c on c.phone_e164 = v.phone and c.deleted_at is null
            on conflict do nothing returning phone_e164`);
          total += r.rows.length;
        }
        await tx.execute(sql`update batches set member_count = (select count(*) from batch_members where batch_id = ${batchId}) where id = ${batchId}`);
      }
      await tx.update(batchRuns).set({ reservedCount: total, requestedCount: total, completedAt: new Date() }).where(eq(batchRuns.id, runId));
    });
    await audit(db, req, { action: 'batches.import', entityType: 'batch_run', entityId: runId, changes: { after: { batches: labels.length, members: total } } });
    return detail(runId);
  }

  /** Planner estimate for the partial "fresh" index; exact when the estimate is small enough to count cheaply. */
  async function freshCount(): Promise<{ estimate: number; exact: boolean }> {
    const plan = await db.execute(sql`explain (format json) select 1 from contacts c where c.lifecycle = 'lead' and c.deleted_at is null and c.suppressed_at is null and c.last_wa_export_at is null and c.phone_e164 is not null`);
    const json = (plan.rows[0] as Record<string, unknown>)['QUERY PLAN'] as { Plan: { 'Plan Rows': number } }[];
    const estimate = json[0]?.Plan['Plan Rows'] ?? 0;
    if (estimate > 50_000) return { estimate, exact: false };
    const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(sql`contacts c`).where(sql`c.lifecycle = 'lead' and c.deleted_at is null and c.suppressed_at is null and c.last_wa_export_at is null and c.phone_e164 is not null`);
    return { estimate: r?.n ?? 0, exact: true };
  }

  /** Re-export a run that has already reserved its members (reservation only exports on create). */
  async function requestExport(runId: string, body: { target: 'csv' | 'sheet'; spreadsheetId?: string; tab?: string }, req: FastifyRequest) {
    const run = await getRun(runId);
    if (run.status === 'reserving') throw badRequest('This run is still reserving contacts; try again once it is ready');
    // An `exporting` run with no job left behind was cut off by a restart and may be tried again.
    if ((await queuedExports(app, [runId])).has(runId)) throw conflict('export_in_progress', 'This run is already being exported to the Sheet');
    const patch: Record<string, unknown> = { exportTarget: body.target, status: 'exporting', error: null };
    if (body.spreadsheetId) patch['sheetSpreadsheetId'] = body.spreadsheetId;
    if (body.tab) patch['sheetTab'] = body.tab;
    await db.update(batchRuns).set(patch).where(eq(batchRuns.id, runId));
    await sendJob(app, QUEUES.batchExport, { runId, target: body.target }, { singletonKey: `export:${runId}` });
    await audit(db, req, { action: 'batch_run.export', entityType: 'batch_run', entityId: runId, changes: { after: { target: body.target } } });
  }

  return { getRun, detail, createRun, listRuns, allocate, createCampaigns, listBatches, importRows, freshCount, runBatches, batchMembers, requestExport };
}
