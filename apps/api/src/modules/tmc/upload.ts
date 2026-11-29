import { and, asc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { batchRuns, batches } from '@aoe/db';
import { toLegacyDigits } from '@aoe/normaliser';
import { getFetch } from '../../lib/http.js';
import { jobProgress } from '../../lib/jobs.js';
import { loadTmcDeleteKey, loadTmcSettings, type TmcSettings } from './settings.js';

const TIMEOUT_MS = 60_000;
/** tmc's bulkdelete takes at most this many ids per call. */
const DELETE_IDS_PER_CALL = 500;
/** The nightly clear stops issuing calls after this long, so it is finished well before the day's run (Legacy Cutover, 15 Oct 2026). */
const CLEAR_DEADLINE_MS = 20 * 60_000;
/** tmc is restarted by hand fairly often and its two instances can disagree while they come up: a 502/503/504 or a dropped connection is tried again after these waits; 400/401 are not. */
const RETRYABLE = new Set([429, 502, 503, 504]);
let retryDelaysMs = [2_000, 5_000, 10_000];
export function setTmcRetryDelays(ms: number[]): void { retryDelaysMs = ms; }

export interface TmcUploadResult { batches: number; rows: number; skipped: number; deleted: number; failed: string[] }
interface TmcRow { name: string; whatsappMobile: string; campaignid: string }
type Attempt<T> = { ok: true; value: T } | { ok: false; retry: boolean; error: string };

async function withRetry<T>(attempt: () => Promise<Attempt<T>>): Promise<T> {
  for (let i = 0; ; i++) {
    const r = await attempt();
    if (r.ok) return r.value;
    const delay = retryDelaysMs[i];
    if (!r.retry || delay === undefined) throw new Error(r.error);
    await new Promise((resolve) => setTimeout(resolve, delay));
  }
}

async function send(url: string, body: unknown, headers: Record<string, string>): Promise<Attempt<Response>> {
  try {
    const res = await getFetch()(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (res.ok) return { ok: true, value: res };
    return { ok: false, retry: RETRYABLE.has(res.status), error: `HTTP ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}` };
  } catch (err) { return { ok: false, retry: true, error: `network: ${(err as Error).message.slice(0, 200)}` }; }
}

/** One request of up to chunkSize rows, the way the Apps Script sent them; the body is the bare array. tmc skips rows it already has, so trying again is safe. */
async function post(url: string, rows: TmcRow[]): Promise<string | null> {
  try { await withRetry(() => send(url, rows, {})); return null; } catch (err) { return (err as Error).message; }
}

/** The contract (Legacy Cutover, 15 Oct 2026): { deleted, byCampaign } with every requested id present. Anything else is not trusted. */
function parseDeleteReply(text: string, ids: string[]): Record<string, number> | null {
  let body: unknown;
  try { body = JSON.parse(text); } catch { return null; }
  const by = (body as { byCampaign?: unknown } | null)?.byCampaign;
  if (!by || typeof by !== 'object') return null;
  const out: Record<string, number> = {};
  for (const id of ids) {
    const n = (by as Record<string, unknown>)[id];
    if (typeof n !== 'number' || !Number.isFinite(n)) return null;
    out[id] = n;
  }
  return out;
}

/**
 * tmc's bulkdelete (Legacy Cutover, 15 Oct 2026): POST { campaignids }, header X-Api-Key; answers { deleted, byCampaign }
 * with every requested id present. 401 without the key, 503 while tmc has no key of its own.
 */
export async function bulkDelete(url: string, key: string, campaignids: string[]): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (let i = 0; i < campaignids.length; i += DELETE_IDS_PER_CALL) {
    const ids = campaignids.slice(i, i + DELETE_IDS_PER_CALL);
    const counts = await withRetry<Record<string, number>>(async () => {
      const r = await send(url, { campaignids: ids }, { 'x-api-key': key });
      if (!r.ok) return { ok: false, retry: r.retry, error: `tmc delete, ${r.error}` };
      const text = await r.value.text().catch(() => '');
      const parsed = parseDeleteReply(text, ids);
      return parsed ? { ok: true, value: parsed } : { ok: false, retry: false, error: `tmc delete, unexpected reply: ${text.slice(0, 200)}` };
    });
    Object.assign(out, counts);
  }
  return out;
}

async function deleteSetup(app: FastifyInstance, s: TmcSettings): Promise<{ key: string } | { error: string } | null> {
  if (!s.deleteEnabled) return null;
  const key = await loadTmcDeleteKey(app);
  return key ? { key } : { error: 'Replace-on-upload is on but no delete key is saved in Settings' };
}

/**
 * Sends the batches' rows (batch id, name, mobile) to tmc's campaign_data, a few chunks at a time. A row without a
 * name is left out and counted, as the sheet upload did; tmc skips rows it already has, so sending again is safe.
 * With deleting on, the batch's old rows go first (15 Oct 2026: no duplicates from a re-upload). Each batch keeps its own result.
 */
export async function uploadToTmc(app: FastifyInstance, runId: string, batchIds: string[] | null, jobId: string | null): Promise<TmcUploadResult> {
  const s = await loadTmcSettings(app);
  const del = await deleteSetup(app, s);
  const rows = await app.db.select().from(batches).where(and(eq(batches.runId, runId), batchIds ? inArray(batches.id, batchIds) : undefined)).orderBy(asc(batches.seq));
  const out: TmcUploadResult = { batches: rows.length, rows: 0, skipped: 0, deleted: 0, failed: [] };
  for (const [i, b] of rows.entries()) {
    let deleted: number | null = null, error: string | null = null;
    if (del && 'error' in del) error = del.error;
    else if (del) {
      try { deleted = (await bulkDelete(s.deleteUrl, del.key, [b.label]))[b.label] ?? 0; out.deleted += deleted; }
      catch (err) { error = `Old rows could not be cleared, nothing uploaded · ${(err as Error).message}`; }
    }
    let sent = 0, skipped = 0, total = 0;
    if (!error) {
      const members = (await app.db.execute(sql`select name, phone_e164 from batch_members where batch_id = ${b.id} and released_at is null order by phone_e164`)).rows as { name: string | null; phone_e164: string }[];
      const data: TmcRow[] = [];
      for (const m of members) {
        const name = (m.name ?? '').trim(), whatsappMobile = toLegacyDigits(m.phone_e164);
        if (!name || !whatsappMobile) { skipped++; continue; }
        data.push({ name, whatsappMobile, campaignid: b.label });
      }
      total = data.length;
      const chunks: TmcRow[][] = [];
      for (let k = 0; k < data.length; k += s.chunkSize) chunks.push(data.slice(k, k + s.chunkSize));
      const errors: string[] = [];
      for (let k = 0; k < chunks.length; k += s.parallel) {
        const results = await Promise.all(chunks.slice(k, k + s.parallel).map((c) => post(s.url, c).then((e) => ({ e, n: c.length }))));
        for (const r of results) { if (r.e) errors.push(r.e); else sent += r.n; }
      }
      if (errors.length) error = `${total - sent} of ${total} rows not accepted · ${[...new Set(errors)].slice(0, 2).join(' · ')}`;
    }
    await app.db.update(batches).set({ tmcUploadedAt: error ? null : new Date(), tmcRows: sent, tmcSkipped: skipped, tmcError: error, tmcClearedAt: null, ...(deleted !== null ? { tmcDeleted: deleted } : {}) }).where(eq(batches.id, b.id));
    out.rows += sent; out.skipped += skipped;
    if (error) out.failed.push(b.label);
    if (jobId) await jobProgress(app.db, jobId, i + 1, out.failed.length, rows.length);
  }
  return out;
}

export interface TmcClearResult { batches: number; deleted: number; runs: string[]; error: string | null }

const istIso = (d: Date) => new Date(d.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10);

/** A run's send date as YYYY-MM-DD from a label suffix or sheet tab that starts with DD-MM-YYYY ("29-10-2026-Eve", "29-10-2026 - 11 AM"). */
export function sendDateFrom(text: string | null | undefined): string | null {
  const m = /^(\d{2})-(\d{2})-(\d{4})/.exec(text?.trim() ?? '');
  if (!m) return null;
  const iso = `${m[3]}-${m[2]}-${m[1]}`;
  const d = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso ? null : iso;
}

interface ClearCandidate { id: string; label: string; tab: string | null; suffix: string | null; createdAt: Date }

/** Runs are made days before they go out (28 Oct 2026), so a run's age counts from its send date; the IST day it was made only when neither name holds one. */
const runSendDate = (b: ClearCandidate) => sendDateFrom(b.suffix) ?? sendDateFrom(b.tab) ?? istIso(b.createdAt);

async function batchesToClear(app: FastifyInstance, now: Date, clearAfterDays: number): Promise<ClearCandidate[]> {
  const today = istIso(now);
  const cutoff = new Date(Date.parse(`${today}T00:00:00Z`) - clearAfterDays * 86_400_000).toISOString().slice(0, 10);
  const rows = await app.db.select({ id: batches.id, label: batches.label, tab: batchRuns.sheetTab, suffix: batchRuns.labelSuffix, createdAt: batchRuns.createdAt })
    .from(batches).innerJoin(batchRuns, eq(batchRuns.id, batches.runId))
    .where(and(isNotNull(batches.tmcUploadedAt), isNull(batches.tmcClearedAt))).orderBy(asc(batchRuns.createdAt), asc(batches.seq));
  return rows.filter((b) => runSendDate(b) < cutoff);
}

/**
 * Clears from tmc the batches of runs whose send date is more than clearAfterDays before today (IST) that were uploaded
 * and not yet cleared (15 Oct 2026: the dashboard shows only current campaigns; a campaign still sending today, or made
 * ahead for a later day, is never touched). Dry run only counts.
 */
export async function clearOldFromTmc(app: FastifyInstance, now = new Date(), dryRun = false, deadlineMs = CLEAR_DEADLINE_MS): Promise<TmcClearResult> {
  const s = await loadTmcSettings(app);
  const old = await batchesToClear(app, now, s.clearAfterDays);
  const runs = [...new Set(old.map((b) => b.tab ?? '?'))];
  if (!old.length || dryRun) return { batches: old.length, deleted: 0, runs, error: null };
  const del = await deleteSetup(app, s);
  if (!del) return { batches: old.length, deleted: 0, runs, error: 'Deleting from tmc is switched off in Settings' };
  if ('error' in del) return { batches: old.length, deleted: 0, runs, error: del.error };
  const started = Date.now();
  let deleted = 0, done = 0;
  for (let i = 0; i < old.length; i += DELETE_IDS_PER_CALL) {
    const minutes = Math.round((Date.now() - started) / 60_000);
    if (Date.now() - started > deadlineMs) return { batches: old.length, deleted, runs, error: `Stopped after ${minutes} min with ${old.length - done} batches left for the next night` };
    const chunk = old.slice(i, i + DELETE_IDS_PER_CALL);
    let counts: Record<string, number>;
    try { counts = await bulkDelete(s.deleteUrl, del.key, chunk.map((b) => b.label)); }
    catch (err) { return { batches: old.length, deleted, runs, error: (err as Error).message.slice(0, 300) }; }
    for (const b of chunk) {
      const n = counts[b.label] ?? 0; deleted += n;
      await app.db.update(batches).set({ tmcClearedAt: now, tmcDeleted: sql`coalesce(${batches.tmcDeleted}, 0) + ${n}` }).where(eq(batches.id, b.id));
    }
    done += chunk.length;
  }
  return { batches: old.length, deleted, runs, error: null };
}
