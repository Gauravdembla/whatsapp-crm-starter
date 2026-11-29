import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { plannerRules, wabaPolicyNotices } from '@aoe/db';
import { audit, type ActorSource } from '../../lib/audit.js';
import { newId } from '../../lib/ids.js';
import { pgArray } from '../../lib/sql.js';
import { parseMetaNotices, type ParsedNotice } from './parse.js';

export const NOTE_PREFIX = 'Meta notice';
const ddmmyyyy = (d: Date) => d.toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata' }).replace(/\//g, '-');

export interface NoticeInput { text: string; subject?: string | null; source: 'paste' | 'webhook' | 'forward'; receivedAt?: Date; messageId?: string | null }
export interface MarkedNotice { kind: ParsedNotice['kind']; accountName: string; number: string | null; metaWabaId: string | null; registryWabaId: string | null; numbersMarked: string[]; duplicate: boolean }
export interface ApplyResult { parsed: number; notices: MarkedNotice[]; rulesAdded: number; numbersMarked: string[] }

interface RegistryRow { number: string; bm: string | null; waba_id: string | null }

/** The do-not-use zone: every number of an active notice, with the reason the registry shows. */
export async function dnuReasons(app: FastifyInstance): Promise<Map<string, string>> {
  const rows = (await app.db.execute(sql`select unnest(numbers_marked) as number, min(received_at) as first_at, count(*) as n from waba_policy_notices where cleared_at is null group by 1`)).rows as { number: string; first_at: string | Date; n: string | number }[];
  return new Map(rows.map((r) => [r.number, `${NOTE_PREFIX} ${ddmmyyyy(new Date(r.first_at))}: sending spam, do not use`]));
}

/** The named number, every registry number in the same WABA (as the sheet records it), and any registry number under Meta's WABA id. */
async function targetsFor(app: FastifyInstance, n: ParsedNotice): Promise<{ numbers: string[]; registryWabaId: string | null }> {
  const named = n.number ? ((await app.db.execute(sql`select number, bm, waba_id from waba_numbers where number = ${n.number}`)).rows[0] as RegistryRow | undefined) : undefined;
  const ids = [named?.waba_id, n.metaWabaId].filter((x): x is string => !!x);
  const sharing = ids.length ? ((await app.db.execute(sql`select number from waba_numbers where waba_id = any(${pgArray(ids, 'text')})`)).rows as { number: string }[]).map((r) => r.number) : [];
  const numbers = [...new Set([...(n.number ? [n.number] : []), ...sharing])].sort();
  return { numbers, registryWabaId: named?.waba_id ?? null };
}

async function neverRule(app: FastifyInstance, actor: ActorSource | null, number: string, note: string): Promise<boolean> {
  const [existing] = await app.db.select({ id: plannerRules.id }).from(plannerRules).where(and(eq(plannerRules.kind, 'waba'), eq(plannerRules.target, number), eq(plannerRules.action, 'never'))).limit(1);
  if (existing) return false;
  const id = newId();
  await app.db.insert(plannerRules).values({ id, kind: 'waba', target: number, action: 'never', value: null, note, until: null, createdBy: actor?.auth?.kind === 'user' ? actor.auth.id : null });
  await audit(app.db, actor, { action: 'planner.rule.save', entityType: 'planner_rule', entityId: id, changes: { after: { kind: 'waba', target: number, action: 'never', note } } });
  return true;
}

/**
 * Reads Meta's notice text and blocks what it names. Each notice is kept with the numbers it blocked; a webhook delivering the
 * same email twice (same message id, account and kind) is counted as a duplicate and changes nothing.
 */
export async function applyNotices(app: FastifyInstance, input: NoticeInput, actor: ActorSource | null): Promise<ApplyResult> {
  const parsed = parseMetaNotices(input.text);
  const receivedAt = input.receivedAt ?? new Date();
  const out: ApplyResult = { parsed: parsed.length, notices: [], rulesAdded: 0, numbersMarked: [] };
  for (const n of parsed) {
    if (input.messageId) {
      const [dup] = await app.db.select({ id: wabaPolicyNotices.id }).from(wabaPolicyNotices).where(and(eq(wabaPolicyNotices.messageId, input.messageId), eq(wabaPolicyNotices.accountName, n.accountName), eq(wabaPolicyNotices.kind, n.kind))).limit(1);
      if (dup) { out.notices.push({ kind: n.kind, accountName: n.accountName, number: n.number, metaWabaId: n.metaWabaId, registryWabaId: null, numbersMarked: [], duplicate: true }); continue; }
    }
    const { numbers, registryWabaId } = await targetsFor(app, n);
    const why = n.kind === 'spam' ? 'sending spam' : 'review confirmed spam';
    for (const number of numbers) {
      const note = `${NOTE_PREFIX} ${ddmmyyyy(receivedAt)}: ${why}, account ${n.accountName}${n.number && number !== n.number ? `, shares its WABA with ${n.number}` : ''}`;
      if (await neverRule(app, actor, number, note)) out.rulesAdded++;
    }
    const id = newId();
    await app.db.insert(wabaPolicyNotices).values({
      id, messageId: input.messageId ?? null, receivedAt, source: input.source, subject: input.subject ?? null, kind: n.kind, accountName: n.accountName,
      number: n.number, metaWabaId: n.metaWabaId, registryWabaId, numbersMarked: numbers, excerpt: n.excerpt, createdBy: actor?.auth?.kind === 'user' ? actor.auth.id : null,
    });
    await audit(app.db, actor, { action: 'waba_notice.apply', entityType: 'waba_policy_notice', entityId: id, changes: { after: { kind: n.kind, accountName: n.accountName, number: n.number, metaWabaId: n.metaWabaId, numbersMarked: numbers, source: input.source } } });
    out.notices.push({ kind: n.kind, accountName: n.accountName, number: n.number, metaWabaId: n.metaWabaId, registryWabaId, numbersMarked: numbers, duplicate: false });
    out.numbersMarked.push(...numbers);
  }
  out.numbersMarked = [...new Set(out.numbersMarked)].sort();
  if (out.numbersMarked.length) await app.db.execute(sql`update waba_numbers set excluded_reason = coalesce(excluded_reason, ${`${NOTE_PREFIX} ${ddmmyyyy(receivedAt)}: sending spam, do not use`}) where number = any(${pgArray(out.numbersMarked, 'text')})`);
  return out;
}

/** Lifts a notice: its numbers come back unless another active notice still names them. Only rules this module wrote are removed. */
export async function clearNotice(app: FastifyInstance, id: string, actor: ActorSource): Promise<{ released: string[]; kept: string[] }> {
  const [n] = await app.db.select().from(wabaPolicyNotices).where(eq(wabaPolicyNotices.id, id)).limit(1);
  if (!n || n.clearedAt) return { released: [], kept: [] };
  await app.db.update(wabaPolicyNotices).set({ clearedAt: new Date(), clearedBy: actor.auth?.kind === 'user' ? actor.auth.id : null }).where(eq(wabaPolicyNotices.id, id));
  const still = new Set(((await app.db.execute(sql`select unnest(numbers_marked) as number from waba_policy_notices where cleared_at is null`)).rows as { number: string }[]).map((r) => r.number));
  const released: string[] = [], kept: string[] = [];
  for (const number of n.numbersMarked) {
    if (still.has(number)) { kept.push(number); continue; }
    await app.db.execute(sql`delete from planner_rules where kind = 'waba' and action = 'never' and target = ${number} and note like ${`${NOTE_PREFIX}%`}`);
    await app.db.execute(sql`update waba_numbers set excluded_reason = null where number = ${number} and excluded_reason like ${`${NOTE_PREFIX}%`}`);
    released.push(number);
  }
  await audit(app.db, actor, { action: 'waba_notice.clear', entityType: 'waba_policy_notice', entityId: id, changes: { after: { released, kept } } });
  return { released, kept };
}

export const listNotices = (app: FastifyInstance) => app.db.select().from(wabaPolicyNotices).orderBy(desc(wabaPolicyNotices.receivedAt)).limit(300);
export const activeNoticeCount = async (app: FastifyInstance) => Number(((await app.db.select({ n: sql<number>`count(*)` }).from(wabaPolicyNotices).where(isNull(wabaPolicyNotices.clearedAt)))[0]?.n ?? 0));
