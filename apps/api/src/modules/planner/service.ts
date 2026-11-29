import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { plannerPlans } from '@aoe/db';
import { batchLabel, leadSourceLabel, WARM_PREFIX } from '@aoe/shared';
import { audit } from '../../lib/audit.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { newId } from '../../lib/ids.js';
import { enqueueTrackedJob } from '../../lib/jobs.js';
import { QUEUES } from '../../plugins/boss.js';
import { audienceDefinition } from '../audience/schemas.js';
import { batchesService } from '../batches/service.js';
import { allocateData, dataStats, releasedOverlap, releasedRows, strengthOf, warmRows, withoutReleased } from './data.js';
import { activeOn, plannerRulesService, userId, type Rule } from './rules.js';
import { allocateWaba, numberHistory, readPool } from './waba.js';
import { writeWabaUsing } from './waba-sheet.js';
import { isEveningLabel } from './time.js';
import { refreshWabaRegistry } from '../waba-numbers/registry.js';
import { poolFromRegistry } from '../waba-numbers/state.js';
import { loadWabaSettings } from '../waba-numbers/settings.js';
import { planSettings, type DataRow, type PlanSettings, type WabaRow } from './schemas.js';
import type { z } from 'zod';
import type { planEditBody } from './schemas.js';

const carried = (rows: WabaRow[]) => rows.filter((r) => r.use).reduce((t, r) => t + r.batches, 0);

type Plan = typeof plannerPlans.$inferSelect;
/** The audience can take at most this many data sets with their own numbers. */
const MAX_QUOTAS = 500;

/** 2026-10-05 → 05-10-2026, the date part of batch names and tabs. */
export const ddmmyyyy = (d: string) => d.split('-').reverse().join('-');

export const planOut = (p: Plan) => ({
  id: p.id, targetDate: p.targetDate, sheetTab: p.sheetTab, status: p.status as 'building' | 'ready' | 'failed' | 'used' | 'discarded',
  // Plans saved before a field existed read it as empty (5 Oct plans have no bm / ratingSource on their numbers).
  settings: planSettings.parse(p.settings),
  // Plans built before 13 Oct 2026 have no sales fields on their data rows.
  dataRows: (p.dataRows as DataRow[]).map((r) => ({ ...r, stats: { ...r.stats, sent60: r.stats.sent60 ?? 0, sales60: r.stats.sales60 ?? 0, salesPer1000Sent: r.stats.salesPer1000Sent ?? null } })),
  wabaRows: (p.wabaRows as Partial<WabaRow>[]).map((r) => ({ ...r, bm: r.bm ?? null, ratingSource: r.ratingSource ?? null }) as WabaRow), facts: p.facts,
  error: p.error, jobId: p.jobId, runId: p.runId, createdAt: p.createdAt, updatedAt: p.updatedAt, usedAt: p.usedAt,
});

/** Shown on the plan when the rotation had to rely on the CRM's own message records for a day the sender log lacks. */
const historyNote = (missing: string[]) => missing.length
  ? `The sender log has no rows for ${missing.map(ddmmyyyy).join(', ')}, so the CRM's own message records were used for ${missing.length === 1 ? 'that day' : 'those days'} (a number that sent 500+ messages in a day counts as used). Sync the Setup WA.Team Campaigns sheet to be sure.`
  : null;

/** A live Meta check younger than this is reused: pressing Suggest twice need not ask Meta twice (the registry job also runs every 30 min). */
const LIVE_REUSE_MS = 10 * 60_000;

export function plannerService(app: FastifyInstance) {
  const db = app.db;
  /** the owner (6 Oct 2026): quality is checked live with Meta before numbers are suggested. */
  async function liveCheck(): Promise<{ wabaLiveAt: string | null; wabaLiveError: string | null }> {
    const last = (await loadWabaSettings(app)).lastRun;
    if (last && Date.now() - Date.parse(last.checkedAt) < LIVE_REUSE_MS) return { wabaLiveAt: last.checkedAt, wabaLiveError: last.errors.length ? last.errors.slice(0, 3).join(' · ') : null };
    try { const live = await refreshWabaRegistry(app); return { wabaLiveAt: live.checkedAt, wabaLiveError: live.errors.length ? live.errors.slice(0, 3).join(' · ') : null }; }
    catch (err) { return { wabaLiveAt: null, wabaLiveError: `Live check failed, using the last known ratings: ${(err as Error).message.slice(0, 200)}` }; }
  }
  async function get(id: string) {
    const [p] = await db.select().from(plannerPlans).where(eq(plannerPlans.id, id)).limit(1);
    if (!p) throw notFound('Plan not found');
    return p;
  }

  /** `req` is null for the 04:30 automatic plan. */
  async function create(settings: PlanSettings, req: FastifyRequest | null) {
    const id = newId();
    const sheetTab = `${ddmmyyyy(settings.targetDate)} - ${settings.webinarTime}`;
    const createdBy = req ? userId(req) : null;
    await db.insert(plannerPlans).values({ id, targetDate: settings.targetDate, sheetTab, settings, createdBy });
    const jobId = await enqueueTrackedJob(app, QUEUES.plannerSuggest, { planId: id }, { createdBy });
    await db.update(plannerPlans).set({ jobId }).where(eq(plannerPlans.id, id));
    await audit(db, req, { action: 'planner.plan.create', entityType: 'planner_plan', entityId: id, changes: { after: settings } });
    return planOut(await get(id));
  }

  /** The job's work: count, score and allocate, then store the suggestion. A WABA read failure still leaves the data plan. */
  async function build(id: string) {
    const plan = await get(id);
    const st = planSettings.parse(plan.settings);
    const rules = activeOn(await plannerRulesService(app).list(), st.targetDate);
    const waba = await pickWaba(id, st, rules);
    // the owner (29 Oct 2026): the run holds only what the rested numbers carry; a failed WABA read leaves the size as asked.
    const total = waba.wabaError ? st.total : Math.min(st.total, waba.wabaCarries * st.batchSize);
    const { stats, runsCounted, since, registrationsError } = await dataStats(app, st.skipDays);
    const released = await releasedRows(app, st.skipDays);
    const warm = await warmRows(app, st);
    const first = [...released, ...warm.rows].reduce((t, r) => t + r.take, 0);
    // The released and warm people also sit in their own data sets; counting them there again left 7 Oct's run 12,515 short.
    const overlap = released.length ? await releasedOverlap(app, st.skipDays) : new Map<string, number>();
    for (const [k, n] of warm.overlap) overlap.set(k, (overlap.get(k) ?? 0) + n);
    const dataRows = [...released, ...warm.rows, ...allocateData(withoutReleased(stats, overlap), rules, { ...st, total: Math.max(0, total - first) })];
    const { wabaRows, ...wabaFacts } = waba;
    const facts = { registrationsSince: since?.toISOString() ?? null, runsCounted, batchesNeeded: Math.ceil(st.total / st.batchSize), peopleCut: st.total - total, registrationsError, ...wabaFacts };
    await db.update(plannerPlans).set({ status: 'ready', dataRows, wabaRows, facts, error: null, updatedAt: new Date() }).where(eq(plannerPlans.id, id));
  }
  async function pickWaba(id: string, st: PlanSettings, rules: Rule[]) {
    let wabaRows: WabaRow[] = [], wabaPool = 0, wabaError: string | null = null, wabaHistoryNote: string | null = null;
    const { wabaLiveAt, wabaLiveError } = await liveCheck();
    try {
      const registry = poolFromRegistry((await db.execute(sql`select * from waba_numbers`)).rows as never[], (await loadWabaSettings(app)).excludedBms);
      const pool = registry.length ? registry : await readPool(app);
      wabaPool = pool.length;
      const { history, logMissingFor, plannedNext } = await numberHistory(app, st.targetDate, id);
      wabaHistoryNote = historyNote(logMissingFor);
      wabaRows = allocateWaba(pool, history, rules, st, plannedNext);
    } catch (err) { wabaError = (err as Error).message.slice(0, 300); }
    return { wabaRows, wabaPool, wabaError, wabaHistoryNote, wabaLiveAt, wabaLiveError, wabaCarries: carried(wabaRows) };
  }
  const failed = (id: string, error: string) => db.update(plannerPlans).set({ status: 'failed', error: error.slice(0, 500), updatedAt: new Date() }).where(eq(plannerPlans.id, id));

  async function list() {
    const rows = await db.select().from(plannerPlans).where(isNull(plannerPlans.deletedAt)).orderBy(desc(plannerPlans.createdAt)).limit(20);
    return { data: rows.map((p) => ({ id: p.id, targetDate: p.targetDate, sheetTab: p.sheetTab, status: planOut(p).status, runId: p.runId, createdAt: p.createdAt, usedAt: p.usedAt })) };
  }

  /** the owner's decisions on rows: use or skip, how many, and a note. A data set not suggested can be added. */
  async function edit(id: string, body: z.infer<typeof planEditBody>, req: FastifyRequest) {
    const plan = await get(id);
    // After "Use this plan" the run is made, so its data sets are fixed; its WABA numbers can still change.
    const wabaOnly = plan.status === 'used' && !body.dataRows?.length;
    if (plan.status !== 'ready' && !wabaOnly) throw conflict('plan_not_editable', plan.status === 'used' ? 'This plan has already been used for a run: only its WABA numbers can change' : 'This plan is not ready yet');
    const data = [...(plan.dataRows as DataRow[])];
    for (const e of body.dataRows ?? []) {
      const row = data.find((r) => r.source === e.source);
      if (row) Object.assign(row, { take: Math.min(e.take, row.available), use: e.use, note: e.note ?? row.note });
      else data.push({ source: e.source, label: leadSourceLabel(e.source), available: e.take, suggested: 0, take: e.take, use: e.use, tier: 'manual', reason: 'Added by you', note: e.note ?? null,
        stats: { contacts: 0, payers: 0, payersPer1000: null, revenue90: 0, sent: 0, registered: 0, regPer1000: null, lastUsed: null, sent60: 0, sales60: 0, salesPer1000Sent: null } });
    }
    const waba = [...(plan.wabaRows as WabaRow[])];
    for (const e of body.wabaRows ?? []) {
      const row = waba.find((r) => r.number === e.number);
      if (!row) throw badRequest(`${e.number} is not in this plan`);
      Object.assign(row, { batches: e.batches, use: e.use, note: e.note ?? row.note });
    }
    await db.update(plannerPlans).set({ dataRows: data, wabaRows: waba, updatedAt: new Date() }).where(eq(plannerPlans.id, id));
    await audit(db, req, { action: 'planner.plan.edit', entityType: 'planner_plan', entityId: id, changes: { after: { dataRows: body.dataRows?.length ?? 0, wabaRows: body.wabaRows?.length ?? 0 } } });
    return planOut(await get(id));
  }

  /** Makes the run exactly as planned: per-set numbers, the owner's batch names, the Sheet tab copied from Temp. */
  async function use(id: string, req: FastifyRequest) {
    const plan = await get(id);
    if (plan.status !== 'ready') throw conflict('plan_not_ready', plan.status === 'used' ? 'This plan has already been used for a run' : 'This plan is not ready yet');
    const st = planSettings.parse(plan.settings);
    // Strongest first: batches are filled in this order and sent in batch order.
    const quotas = (plan.dataRows as DataRow[]).filter((r) => r.use && r.take > 0)
      .sort((a, b) => strengthOf(b) - strengthOf(a)).map((r) => ({ source: r.source, limit: r.take }));
    if (!quotas.length) throw badRequest('Choose at least one data set with a number to take');
    if (quotas.length > MAX_QUOTAS) throw badRequest(`A run takes at most ${MAX_QUOTAS} data sets; this plan uses ${quotas.length}`);
    const total = quotas.reduce((t, q) => t + q.limit, 0);
    const audience = audienceDefinition.parse({
      include: { leadSourceQuotas: quotas }, limit: total, order: 'oldest_first', topUp: false,
      // Warm people were messaged days ago by nature: with a warm row the run rests everyone `warmRestDays`; the other sets were
      // sized at the plan's own rest and are taken longest-rested first, so they still come from people rested that long.
      exclude: { recentlyContactedDays: quotas.some((q) => q.source.startsWith(WARM_PREFIX)) ? Math.min(st.skipDays, st.warmRestDays) : st.skipDays, customers: true, nameHasSpecialCharacters: true },
    });
    // An evening webinar's batches carry "-Eve" (15 Oct 2026: a second run the same day must not reuse the morning's names).
    const run = await batchesService(app).createRun({ audience, batchSize: st.batchSize, labelPrefix: 'Batch', labelSuffix: `${ddmmyyyy(plan.targetDate)}${isEveningLabel(st.webinarTime) ? '-Eve' : ''}`, sheetTab: plan.sheetTab, exportTarget: 'sheet' }, req);
    await db.update(plannerPlans).set({ status: 'used', runId: run.id, usedAt: new Date(), updatedAt: new Date() }).where(eq(plannerPlans.id, id));
    await audit(db, req, { action: 'planner.plan.use', entityType: 'planner_plan', entityId: id, changes: { after: { runId: run.id, total, dataSets: quotas.length } } });
    await writeWabaSheet(id, req);
    return { runId: run.id, jobId: run.jobId ?? null };
  }

  /**
   * Picks the WABA numbers again (after a live Meta check) for a ready or used plan, sized to the run's real
   * batches when it has one. Nothing is written to the sheet until "Write to WABA Using".
   */
  /**
   * Picks the numbers again in the background: a live Meta check takes ~30 s, longer than the browser waited on
   * 8 Oct 2026 (three presses each finished on the server but the page showed an error). The page polls `wabaBuilding`.
   */
  async function resuggestWaba(id: string, req: FastifyRequest) {
    const plan = await get(id);
    if (plan.status !== 'ready' && plan.status !== 'used') throw conflict('plan_not_ready', 'This plan is not ready yet');
    if ((plan.facts as { wabaBuilding?: boolean }).wabaBuilding) throw conflict('waba_building', 'The numbers are already being picked again. Wait half a minute; the list refreshes by itself.');
    await db.update(plannerPlans).set({ facts: { ...(plan.facts as Record<string, unknown>), wabaBuilding: true, wabaError: null }, updatedAt: new Date() }).where(eq(plannerPlans.id, id));
    await enqueueTrackedJob(app, QUEUES.plannerWabaResuggest, { planId: id }, { createdBy: userId(req) });
    await audit(db, req, { action: 'planner.plan.waba_resuggest', entityType: 'planner_plan', entityId: id, changes: {} });
    return planOut(await get(id));
  }

  /** The job's work for resuggestWaba: live check, rotation, allocation sized to the run's real batches. */
  async function buildWaba(id: string) {
    const plan = await get(id);
    const st = planSettings.parse(plan.settings);
    const runBatches = plan.runId ? (await batchesService(app).runBatches(plan.runId)).filter((r) => r.b.memberCount > 0).length : 0;
    const sized = runBatches ? { ...st, total: runBatches * st.batchSize } : st;
    const live = await liveCheck();
    const pool = poolFromRegistry((await db.execute(sql`select * from waba_numbers`)).rows as never[], (await loadWabaSettings(app)).excludedBms);
    const { history, logMissingFor, plannedNext } = await numberHistory(app, st.targetDate, id);
    const wabaRows = allocateWaba(pool.length ? pool : await readPool(app), history, activeOn(await plannerRulesService(app).list(), st.targetDate), sized, plannedNext);
    const facts = { ...(plan.facts as Record<string, unknown>), ...live, wabaHistoryNote: historyNote(logMissingFor), batchesNeeded: Math.ceil(sized.total / sized.batchSize), wabaCarries: carried(wabaRows), wabaError: null, wabaBuilding: false, wabaBuiltAt: new Date().toISOString() };
    await db.update(plannerPlans).set({ wabaRows, facts, updatedAt: new Date() }).where(eq(plannerPlans.id, id));
  }
  async function wabaFailed(id: string, error: string) {
    const plan = await get(id);
    await db.update(plannerPlans).set({ facts: { ...(plan.facts as Record<string, unknown>), wabaBuilding: false, wabaError: error.slice(0, 300) }, updatedAt: new Date() }).where(eq(plannerPlans.id, id));
  }

  /** The plan's numbers into "WABA Using" (A = batches, B = number). A failure is kept on the plan and shown. */
  async function writeWabaSheet(id: string, req: FastifyRequest) {
    const plan = await get(id);
    if (plan.status !== 'used' && plan.status !== 'ready') throw conflict('plan_not_ready', 'This plan is not ready yet');
    const rows = (plan.wabaRows as WabaRow[]).filter((r) => r.use && r.batches > 0).map((r) => ({ number: r.number, batches: r.batches }));
    let wabaSheet: { at: string; written: number; error: string | null };
    try { wabaSheet = { at: new Date().toISOString(), ...(await writeWabaUsing(app, rows)), error: null }; }
    catch (err) { wabaSheet = { at: new Date().toISOString(), written: 0, error: (err as Error).message.slice(0, 300) }; }
    await db.update(plannerPlans).set({ facts: { ...(plan.facts as Record<string, unknown>), wabaSheet }, updatedAt: new Date() }).where(eq(plannerPlans.id, id));
    await audit(db, req, { action: 'planner.plan.waba_sheet', entityType: 'planner_plan', entityId: id, changes: { after: wabaSheet } });
    return planOut(await get(id));
  }

  async function discard(id: string, req: FastifyRequest) {
    const plan = await get(id);
    if (plan.status === 'used') throw conflict('plan_used', 'This plan has already been used for a run');
    await db.update(plannerPlans).set({ status: 'discarded', updatedAt: new Date() }).where(eq(plannerPlans.id, id));
    await audit(db, req, { action: 'planner.plan.discard', entityType: 'planner_plan', entityId: id, changes: {} });
  }

  /** Off the Plan a run page for good; a run made from it, its batches and who was sent are not touched. */
  async function remove(id: string, req: FastifyRequest) {
    const plan = await get(id);
    await db.update(plannerPlans).set({ deletedAt: new Date() }).where(and(eq(plannerPlans.id, id), isNull(plannerPlans.deletedAt)));
    await audit(db, req, { action: 'planner.plan.delete', entityType: 'planner_plan', entityId: id, changes: { before: { sheetTab: plan.sheetTab, status: plan.status, runId: plan.runId } } });
  }

  /** Batch → WABA number in send order: the run's real batch names once used, else the names it will get. */
  async function wabaCsv(id: string) {
    const plan = await get(id);
    const st = planSettings.parse(plan.settings);
    const numbers = (plan.wabaRows as WabaRow[]).filter((r) => r.use && r.batches > 0);
    let labels: string[] = [];
    if (plan.runId) labels = (await batchesService(app).runBatches(plan.runId)).map((r) => r.b.label);
    const needed = Math.ceil(st.total / st.batchSize);
    const lines = ['Batch,WABA Number,Limit,Rating'];
    let seq = 0;
    for (const n of numbers) for (let i = 0; i < n.batches; i++) {
      seq++;
      const label = labels[seq - 1] ?? (plan.runId ? '' : seq <= needed ? batchLabel('Batch', seq, ddmmyyyy(plan.targetDate)) : '');
      lines.push([label || `(no batch ${seq})`, n.number.replace(/^\+/, ''), n.limit ?? '', n.rating ?? ''].join(','));
    }
    return `${lines.join('\n')}\n`;
  }

  return { create, build, failed, list, get: async (id: string) => planOut(await get(id)), edit, use, discard, remove, wabaCsv, writeWabaSheet, resuggestWaba, buildWaba, wabaFailed };
}
