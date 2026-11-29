import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, eq, ne } from 'drizzle-orm';
import { webinars, webinarTagRules, webinarHistory, type Db, type DbTx } from '@aoe/db';
import type { AuthContext } from '../../plugins/auth.js';
import { QUEUES } from '../../plugins/boss.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { newId } from '../../lib/ids.js';
import { audit } from '../../lib/audit.js';
import { emitEvent } from '../../lib/events.js';
import { sendJob } from '../../lib/queue.js';
import { buildWebinarTag, legacyWebinarDate, webinarLabels, DEFAULT_TZ } from '../../lib/webinar-format.js';
import type { CreateWebinarBody, PatchWebinarBody, PublicWebinarDto, WebinarDto } from './schemas.js';

export type WebinarRow = typeof webinars.$inferSelect;
type TagRule = typeof webinarTagRules.$inferSelect;

export const toWebinarDto = (w: WebinarRow): WebinarDto => w;

export function toPublicWebinarDto(w: WebinarRow, successorWebinarId: string | null = null): PublicWebinarDto {
  return {
    ...w, webinardate: w.startsAt ? legacyWebinarDate(w.startsAt, w.tz) : null,
    programcode: w.programCode, programname: w.programName, webinarid: w.webinarId, day: w.dayLabel, date: w.dateLabel, time: w.timeLabel,
    webinartag: w.tag, eventtype: w.eventType, wagrouplink: w.waGroupLink, wagroupname: w.waGroupName,
    webinarregistrationlink: w.registrationLink, joininglink: w.joiningLink, transitiontime: w.transitionAt,
    futurewebinarid: successorWebinarId, customFields: w.custom,
  };
}

/** Labels and tag derived from `startsAt`; the tag is kept when locked or when no rule applies. */
function derive(base: { startsAt: Date | null; tz: string; tag: string | null; tagLocked: boolean }, rule: TagRule | null) {
  const labels = base.startsAt ? webinarLabels(base.startsAt, base.tz) : { dayLabel: null, dateLabel: null, timeLabel: null };
  const tag = base.tagLocked || !rule ? base.tag : (buildWebinarTag(rule, base.startsAt, base.tz) || null);
  return { ...labels, tag };
}

export function webinarService(app: FastifyInstance) {
  const db = app.db;

  const getRule = async (dbx: Db | DbTx, id: string | null): Promise<TagRule | null> => {
    const [r] = id
      ? await dbx.select().from(webinarTagRules).where(eq(webinarTagRules.id, id)).limit(1)
      : await dbx.select().from(webinarTagRules).where(eq(webinarTagRules.isDefault, true)).limit(1);
    if (id && !r) throw badRequest('Unknown tag rule');
    return r ?? null;
  };

  const get = async (id: string, dbx: Db | DbTx = db): Promise<WebinarRow> => {
    const [w] = await dbx.select().from(webinars).where(eq(webinars.id, id)).limit(1);
    if (!w) throw notFound('Webinar');
    return w;
  };

  const assertSuccessor = async (dbx: Db | DbTx, selfId: string | null, successorId: string | null) => {
    if (!successorId) return;
    if (successorId === selfId) throw badRequest('A webinar cannot be its own successor');
    const [s] = await dbx.select({ role: webinars.role }).from(webinars).where(eq(webinars.id, successorId)).limit(1);
    if (!s) throw badRequest('Successor webinar not found');
    if (s.role !== 'future') throw badRequest('Successor must be a future webinar');
  };

  const successorWebinarId = async (w: WebinarRow): Promise<string | null> => {
    if (!w.successorId) return null;
    const [s] = await db.select({ webinarId: webinars.webinarId }).from(webinars).where(eq(webinars.id, w.successorId)).limit(1);
    return s?.webinarId ?? null;
  };

  const history = (dbx: Db | DbTx, w: WebinarRow, action: string, actorId: string | null) =>
    dbx.insert(webinarHistory).values({ webinarId: w.id, action, snapshot: w as unknown as Record<string, unknown>, actorId });

  const emitCurrentChanged = async (dbx: Db | DbTx, w: WebinarRow, actor: AuthContext | null) =>
    emitEvent(app, dbx, { type: 'webinar.current_changed', aggregateType: 'webinar', aggregateId: w.id, payload: toPublicWebinarDto(w, await successorWebinarId(w)), actor });

  /** (Re)schedules the pg-boss transition job; cancels any previous one. */
  const syncTransitionJob = async (w: WebinarRow): Promise<WebinarRow> => {
    if (w.transitionJobId) await app.boss.cancel(QUEUES.webinarTransition, w.transitionJobId).catch(() => {});
    const wants = w.role === 'current' && w.transitionAt && w.successorId;
    const jobId = wants
      ? await sendJob(app, QUEUES.webinarTransition, { webinarId: w.id }, { singletonKey: `webinar:${w.id}`, startAfter: w.transitionAt!, retryLimit: 3, retryDelay: 30, queueOptions: { policy: 'stately' } })
      : null;
    if (wants && !jobId) app.log.warn({ webinarId: w.id }, 'transition job not enqueued (duplicate in flight)');
    const [row] = await db.update(webinars).set({ transitionJobId: jobId ?? (wants ? w.transitionJobId : null) }).where(eq(webinars.id, w.id)).returning();
    return row ?? w;
  };

  async function create(body: CreateWebinarBody, req: FastifyRequest): Promise<WebinarRow> {
    const tz = body.tz ?? DEFAULT_TZ;
    const rule = await getRule(db, body.tagRuleId ?? null);
    await assertSuccessor(db, null, body.successorId ?? null);
    if (body.role === 'current') {
      const [cur] = await db.select({ id: webinars.id }).from(webinars).where(and(eq(webinars.programCode, body.programCode), eq(webinars.role, 'current'))).limit(1);
      if (cur) throw conflict('current_exists', `A current webinar already exists for program ${body.programCode}`);
    }
    const tagLocked = body.tagLocked ?? (body.tag != null);
    const base = { startsAt: body.startsAt ?? null, tz, tag: body.tag ?? null, tagLocked };
    const [w] = await db.insert(webinars).values({
      id: newId(), programCode: body.programCode, role: body.role, webinarId: body.webinarId ?? null, programName: body.programName ?? null,
      eventType: body.eventType ?? null, duration: body.duration ?? null, template: body.template ?? null, waGroupLink: body.waGroupLink ?? null,
      waGroupName: body.waGroupName ?? null, registrationLink: body.registrationLink ?? null, joiningLink: body.joiningLink ?? null,
      ...base, ...derive(base, rule), tagRuleId: rule?.id ?? null, transitionAt: body.transitionAt ?? null, successorId: body.successorId ?? null,
      custom: body.custom ?? {}, createdBy: req.auth?.kind === 'user' ? req.auth.id : null,
    }).returning();
    await history(db, w!, 'created', req.auth?.id ?? null);
    await audit(db, req, { action: 'webinar.create', entityType: 'webinar', entityId: w!.id, changes: { after: { programCode: w!.programCode, role: w!.role, startsAt: w!.startsAt } } });
    const saved = await syncTransitionJob(w!);
    if (saved.role === 'current') await emitCurrentChanged(db, saved, req.auth);
    return saved;
  }

  async function update(id: string, body: PatchWebinarBody, req: FastifyRequest): Promise<WebinarRow> {
    const cur = await get(id);
    if (cur.role === 'past') throw badRequest('Past webinars cannot be edited');
    const tagRuleId = body.tagRuleId === undefined ? cur.tagRuleId : body.tagRuleId;
    const rule = await getRule(db, tagRuleId);
    await assertSuccessor(db, id, body.successorId === undefined ? cur.successorId : body.successorId);
    const tagLocked = body.tagLocked ?? (body.tag !== undefined && body.tag !== null ? true : cur.tagLocked);
    const base = { startsAt: body.startsAt === undefined ? cur.startsAt : body.startsAt, tz: body.tz ?? cur.tz, tag: body.tag === undefined ? cur.tag : body.tag, tagLocked };
    const [w] = await db.update(webinars).set({
      ...body, ...base, ...derive(base, rule), tagRuleId: rule?.id ?? null, updatedAt: new Date(),
    }).where(eq(webinars.id, id)).returning();
    await history(db, w!, 'updated', req.auth?.id ?? null);
    await audit(db, req, { action: 'webinar.update', entityType: 'webinar', entityId: id, changes: { before: { startsAt: cur.startsAt, tag: cur.tag, transitionAt: cur.transitionAt, successorId: cur.successorId }, after: body } });
    return syncTransitionJob(w!);
  }

  /** Delete = retire to `past` (rows are never removed). */
  async function retire(id: string, req: FastifyRequest): Promise<WebinarRow> {
    const cur = await get(id);
    if (cur.role === 'past') return cur;
    if (cur.transitionJobId) await app.boss.cancel(QUEUES.webinarTransition, cur.transitionJobId).catch(() => {});
    const [w] = await db.update(webinars).set({ role: 'past', transitionJobId: null, updatedAt: new Date() }).where(eq(webinars.id, id)).returning();
    const orphans = await db.update(webinars).set({ successorId: null }).where(and(eq(webinars.successorId, id), ne(webinars.id, id))).returning();
    for (const o of orphans) await syncTransitionJob(o);
    await history(db, w!, 'retired', req.auth?.id ?? null);
    await audit(db, req, { action: 'webinar.retire', entityType: 'webinar', entityId: id });
    return w!;
  }

  /**
   * Atomic current→past / successor→current swap. Returns the new current webinar, or null when
   * the inputs are stale (successor no longer future, current no longer current).
   */
  async function performTransition(input: { currentId: string | null; successorId: string; actor: AuthContext | null; reason: string }): Promise<WebinarRow | null> {
    const result = await db.transaction(async (tx) => {
      const [succ] = await tx.select().from(webinars).where(eq(webinars.id, input.successorId)).for('update');
      if (!succ || succ.role !== 'future') return null;
      let current: WebinarRow | undefined;
      if (input.currentId) [current] = await tx.select().from(webinars).where(eq(webinars.id, input.currentId)).for('update');
      else [current] = await tx.select().from(webinars).where(and(eq(webinars.programCode, succ.programCode), eq(webinars.role, 'current'))).for('update');
      if (input.currentId && current?.role !== 'current') return null;
      const programCode = current?.programCode ?? succ.programCode;
      if (current) {
        const [retired] = await tx.update(webinars).set({ role: 'past', transitionJobId: null, updatedAt: new Date() }).where(eq(webinars.id, current.id)).returning();
        await history(tx, retired!, `retired:${input.reason}`, input.actor?.id ?? null);
      }
      const [promoted] = await tx.update(webinars).set({ role: 'current', programCode, updatedAt: new Date() }).where(eq(webinars.id, succ.id)).returning();
      await history(tx, promoted!, `promoted:${input.reason}`, input.actor?.id ?? null);
      await emitCurrentChanged(tx, promoted!, input.actor);
      return promoted!;
    });
    if (!result) return null;
    return syncTransitionJob(result);
  }

  async function promote(id: string, req: FastifyRequest): Promise<WebinarRow> {
    const w = await get(id);
    let out: WebinarRow | null;
    if (w.role === 'future') out = await performTransition({ currentId: null, successorId: id, actor: req.auth, reason: 'manual' });
    else if (w.role === 'current' && w.successorId) out = await performTransition({ currentId: id, successorId: w.successorId, actor: req.auth, reason: 'manual' });
    else throw badRequest('Only a future webinar, or a current webinar with a successor, can be promoted');
    if (!out) throw conflict('stale_transition', 'The webinar state changed; reload and retry');
    await audit(db, req, { action: 'webinar.promote', entityType: 'webinar', entityId: id, changes: { after: { current: out.id } } });
    return out;
  }

  return { get, getRule, create, update, retire, promote, performTransition, emitCurrentChanged, successorWebinarId, syncTransitionJob };
}
export type WebinarService = ReturnType<typeof webinarService>;
