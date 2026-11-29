import { sql, type SQL } from 'drizzle-orm';
import { contactCounts, contacts, type Db } from '@aoe/db';
import type { ContactLifecycle } from '@aoe/shared';
import type { CountMode } from './schemas.js';
import { isStatementTimeout } from '../../lib/sql.js';

export interface CountResult { count: number | null; countIsExact: boolean }

const EXACT_TIMEOUT_MS = 5_000;
/** Below this planner estimate an exact count is cheap (index-backed) and far more useful to the UI than a rough guess. */
const EXACT_BELOW = 10_000;

/** Planner row estimate for `select 1 from contacts where <where>` — costs one EXPLAIN, never touches the heap. */
export async function estimateRows(db: Db, where: SQL): Promise<number> {
  const r = await db.execute(sql`explain (format json) select 1 from ${contacts} where ${where}`);
  const plan = (r.rows[0] as { 'QUERY PLAN': { Plan: { 'Plan Rows': number } }[] })['QUERY PLAN'];
  return Math.max(0, Math.round(plan[0]?.Plan['Plan Rows'] ?? 0));
}

/** `count(*)` under a statement timeout; null when Postgres gives up. */
export async function exactRows(db: Db, where: SQL, timeoutMs = EXACT_TIMEOUT_MS): Promise<number | null> {
  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`set local statement_timeout = ${sql.raw(String(timeoutMs))}`);
      const r = await tx.execute(sql`select count(*)::int as n from ${contacts} where ${where}`);
      return (r.rows[0] as { n: number }).n;
    });
  } catch (e) {
    if (isStatementTimeout(e)) return null;
    throw e;
  }
}

/** Maintained by the nightly counts job; empty until the first run (then we fall back to EXPLAIN). */
async function tableCount(db: Db, lifecycle: ContactLifecycle | undefined): Promise<number | null> {
  const rows = await db.select({ lifecycle: contactCounts.lifecycle, count: contactCounts.count }).from(contactCounts);
  if (!rows.length) return null;
  if (lifecycle) return rows.find(r => r.lifecycle === lifecycle)?.count ?? 0;
  return rows.filter(r => r.lifecycle !== 'all').reduce((s, r) => s + Number(r.count), 0);
}

export interface CountOptions { mode: CountMode; where: SQL; unfilteredLifecycle?: ContactLifecycle | undefined; isUnfiltered?: boolean }

export async function countContacts(db: Db, o: CountOptions): Promise<CountResult> {
  if (o.mode === 'none') return { count: null, countIsExact: false };
  if (o.mode === 'exact') {
    const n = await exactRows(db, o.where);
    return n === null ? { count: await estimateRows(db, o.where), countIsExact: false } : { count: n, countIsExact: true };
  }
  if (o.isUnfiltered) {
    const n = await tableCount(db, o.unfilteredLifecycle);
    if (n !== null && n >= EXACT_BELOW) return { count: n, countIsExact: false };
  }
  const est = await estimateRows(db, o.where);
  if (est < EXACT_BELOW) {
    const n = await exactRows(db, o.where, 1_000);
    if (n !== null) return { count: n, countIsExact: true };
  }
  return { count: est, countIsExact: false };
}
