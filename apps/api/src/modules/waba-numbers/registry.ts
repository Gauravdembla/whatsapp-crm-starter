import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { wabaNumbers } from '@aoe/db';
import { getGoogleSheetsClient, SHEETS_API } from '../../lib/google-sheets.js';
import { getFetch } from '../../lib/http.js';
import { wabaNumber } from '../sheet-sync/senders.js';
import { loadWabaSettings, saveWabaSettings } from './settings.js';
import { dnuReasons } from '../waba-notices/service.js';

const GRAPH = 'https://graph.facebook.com';
const FIELDS = 'display_phone_number,quality_rating,whatsapp_business_manager_messaging_limit,status,name_status';
const CONCURRENCY = 4;
const norm = (h: string) => h.toLowerCase().replace(/[^a-z0-9]/g, '');
const letter = (i: number): string => (i < 26 ? String.fromCharCode(65 + i) : letter(Math.floor(i / 26) - 1) + String.fromCharCode(65 + (i % 26)));

/**
 * The BM in a channel name, written many ways in the sheet: "BM05 | 918…", "❌ BM05 | …", "M|B11|10K|G|918…",
 * "B14 | …", "BM 14 | …", "NAP-NS1 | …". B11, BM 11 and BM011 are all BM11. The "BM Access tokens" tab
 * ("BM 11") goes through the same rule so the two match.
 */
export function bmCode(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const parts = raw.replace(/❌/g, '').split('|').map((p) => p.trim());
  let head = (/^m$/i.test(parts[0] ?? '') ? parts[1] : parts[0]) ?? '';
  head = head.replace(/\(\s*r\s*\)/gi, '').replace(/^(nap|npa|dnu|del|r)\s*-?\s*/i, '').replace(/\s+/g, '').toUpperCase();
  const m = /^([A-Z#]+?)0*(\d+)$/.exec(head);
  if (!m) return head || null;
  // "B11" is BM11; "BNS1", "BM NS1" and "BMVS#1" are the BMs NS1 and VS1 (the owner, 7 Oct 2026: BNS1 and NS1 are one BM).
  const name = m[1]!.replace(/#/g, '');
  const letters = name === 'B' || name === 'BM' ? 'BM' : name.replace(/^BM?(?=[A-Z])/, '');
  // BM numbers are written with two digits (BM05, BM11), the way the sheet names them.
  return `${letters}${letters === 'BM' ? String(Number(m[2])).padStart(2, '0') : Number(m[2])}`;
}

/** Why a number is never suggested (the owner, 6 Oct 2026): its BM is not for campaigns, ❌ in its channel name, or PENDING. */
export function sheetExclusion(channelName: string | null, status: string | null, bm: string | null = null, excludedBms: string[] = [], platform = 'wa.team'): string | null {
  if (platform === 'wa.cloud') return 'Wa.Cloud number: campaigns use wa.team numbers only';
  if (bm && excludedBms.includes(bm)) return bm === 'IC' ? 'Inner community channel: not for campaigns' : `${bm} numbers are not used for campaigns`;
  if (channelName && channelName.includes('❌')) return 'Marked ❌ in the sheet';
  if (channelName && /^\s*(dnu|del)\b/i.test(channelName.replace(/❌/g, '').trim())) return 'Marked do-not-use in the sheet';
  if (status && /pending/i.test(status)) return 'PENDING';
  return null;
}

/** Meta's "TIER_100K" → "100K". */
export const tierLimit = (t: string | null | undefined) => (t ? t.replace(/^TIER_/i, '').toUpperCase() : null);

async function sheet(app: FastifyInstance, id: string, ranges: string[]) {
  const client = await getGoogleSheetsClient(app);
  const q = ranges.map((r) => `ranges=${encodeURIComponent(r)}`).join('&');
  const res = await getFetch()(`${SHEETS_API}/${encodeURIComponent(id)}/values:batchGet?${q}`, { headers: { authorization: `Bearer ${await client.getAccessToken()}` }, signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`WABA Details sheet read failed: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  return ((await res.json()) as { valueRanges: { values?: unknown[][] }[] }).valueRanges.map((v) => (v.values ?? []).map((r) => r.map((c) => String(c ?? '').trim())));
}

/** Only the named columns of a tab, so token columns are never read. */
async function columns(app: FastifyInstance, id: string, tab: string, wanted: Record<string, RegExp>): Promise<Record<string, string>[]> {
  const [head] = await sheet(app, id, [`'${tab}'!1:1`]);
  const header = (head?.[0] ?? []).map(norm);
  const keys = Object.keys(wanted).filter((k) => header.findIndex((h) => wanted[k]!.test(h)) !== -1);
  const idx = keys.map((k) => header.findIndex((h) => wanted[k]!.test(h)));
  const got = keys.length ? await sheet(app, id, idx.map((i) => `'${tab}'!${letter(i)}2:${letter(i)}`)) : [];
  const n = Math.max(0, ...got.map((c) => c.length));
  return Array.from({ length: n }, (_, r) => Object.fromEntries(keys.map((k, j) => [k, got[j]?.[r]?.[0] ?? ''])));
}

interface Row { number: string; bm: string | null; channelName: string | null; platform: string; wabaId: string | null; phoneNumberId: string | null; sheetQuality: string | null; sheetLimit: string | null; sheetStatus: string | null; excludedReason: string | null }
export interface RegistryResult { checkedAt: string; numbers: number; bms: Record<string, { numbers: number; live: number; failed: number; token: boolean }>; errors: string[] }

/**
 * Reads the numbers and their BM from the sheet, then asks Meta, BM by BM, for every number's quality, status and
 * the BM's messaging limit with that BM's own token. A BM without a token keeps the sheet's values.
 */
export async function refreshWabaRegistry(app: FastifyInstance): Promise<RegistryResult> {
  const s = await loadWabaSettings(app);
  const blank = (v: string | undefined) => (v && v !== 'N/A' && v !== '-' ? v : null);
  const team = await columns(app, s.spreadsheetId, s.teamTab, { number: /^wabano$/, channel: /^channelname$/, limit: /^messaginglimit$/, quality: /^qualityscore$/, status: /^flagstatus$/, wabaId: /^wabaid$/, phoneId: /^phonenumberid$/ });
  const cloud = await columns(app, s.spreadsheetId, s.cloudTab, { number: /^wabano$/, bm: /^bmname$/, limit: /^messaginglimit$/, quality: /^qualityscore$/, status: /^connectionstatus$/, wabaId: /^wabaid$/, phoneId: /^phonenumberid$/ });
  const dnu = await dnuReasons(app);
  const rows = new Map<string, Row>();
  for (const [platform, list] of [['wa.team', team], ['wa.cloud', cloud]] as const) for (const r of list) {
    const number = wabaNumber(r.number ?? '');
    if (!number || rows.has(number)) continue;
    const channelName = blank(r.channel) ?? null;
    rows.set(number, {
      number, platform, channelName, bm: bmCode(r.bm || channelName), wabaId: blank(r.wabaId), phoneNumberId: blank(r.phoneId),
      sheetQuality: blank(r.quality)?.toUpperCase() ?? null, sheetLimit: blank(r.limit)?.toUpperCase() ?? null, sheetStatus: blank(r.status)?.toUpperCase() ?? null,
      excludedReason: sheetExclusion(channelName, r.status ?? null, bmCode(r.bm || channelName), s.excludedBms, platform) ?? dnu.get(number) ?? null,
    });
  }
  const [tokens] = await sheet(app, s.spreadsheetId, [`'${s.tokensTab}'!A2:B`]);
  const tokenOf = new Map((tokens ?? []).filter((r) => r[0] && /^EAA/.test(r[1] ?? '')).map((r) => [bmCode(r[0]), r[1]!]));
  const out: RegistryResult = { checkedAt: new Date().toISOString(), numbers: rows.size, bms: {}, errors: [] };
  for (const r of rows.values()) { const k = r.bm ?? '(none)'; out.bms[k] ??= { numbers: 0, live: 0, failed: 0, token: tokenOf.has(r.bm) }; out.bms[k].numbers++; }
  await app.db.transaction(async (tx) => {
    for (const r of rows.values()) {
      await tx.insert(wabaNumbers).values({ ...r, seenAt: new Date() }).onConflictDoUpdate({ target: wabaNumbers.number, set: { ...r, seenAt: new Date() } });
    }
  });
  const live = await askMeta(app, s.graphVersion, [...rows.values()], tokenOf, out);
  for (const l of live) {
    await app.db.execute(sql`update waba_numbers set live_quality = ${l.quality}, live_status = ${l.status}, live_bm_limit = ${l.limit}, name_status = ${l.nameStatus},
      live_checked_at = now(), live_error = null where number = ${l.number}`);
  }
  await saveWabaSettings(app, { lastRun: out });
  return out;
}

interface Live { number: string; quality: string | null; status: string | null; limit: string | null; nameStatus: string | null }

/** One `/{waba-id}/phone_numbers` call per WABA account, a few at a time; a failure is kept against that BM. */
async function askMeta(app: FastifyInstance, version: string, rows: Row[], tokenOf: Map<string | null, string>, out: RegistryResult): Promise<Live[]> {
  const jobs = [...new Map(rows.filter((r) => r.wabaId && tokenOf.has(r.bm)).map((r) => [r.wabaId!, r.bm!])).entries()];
  const found: Live[] = [];
  for (let i = 0; i < jobs.length; i += CONCURRENCY) {
    await Promise.all(jobs.slice(i, i + CONCURRENCY).map(async ([wabaId, bm]) => {
      try {
        const res = await getFetch()(`${GRAPH}/${version}/${encodeURIComponent(wabaId)}/phone_numbers?fields=${FIELDS}&limit=100`,
          { headers: { authorization: `Bearer ${tokenOf.get(bm)}` }, signal: AbortSignal.timeout(15_000) });
        const j = (await res.json()) as { data?: { display_phone_number?: string; quality_rating?: string; status?: string; whatsapp_business_manager_messaging_limit?: string; name_status?: string }[]; error?: { message?: string } };
        if (!res.ok) throw new Error(`Meta HTTP ${res.status}: ${(j.error?.message ?? '').slice(0, 160)}`);
        for (const p of j.data ?? []) {
          const number = wabaNumber(p.display_phone_number ?? '');
          if (!number) continue;
          found.push({ number, quality: p.quality_rating?.toUpperCase() ?? null, status: p.status?.toUpperCase() ?? null, limit: tierLimit(p.whatsapp_business_manager_messaging_limit), nameStatus: p.name_status ?? null });
          out.bms[bm]!.live++;
        }
      } catch (err) {
        out.bms[bm]!.failed++;
        const msg = `${bm} (${wabaId}): ${(err as Error).message.slice(0, 200)}`;
        if (out.errors.length < 20) out.errors.push(msg);
        await app.db.execute(sql`update waba_numbers set live_error = ${msg} where waba_id = ${wabaId}`);
      }
    }));
  }
  return found;
}
