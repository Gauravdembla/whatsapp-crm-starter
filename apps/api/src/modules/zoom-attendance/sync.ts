import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { zoomAttendance, zoomWebinars } from '@aoe/db';
import { toE164 } from '@aoe/normaliser';
import { getGoogleSheetsClient, SHEETS_API } from '../../lib/google-sheets.js';
import { getFetch } from '../../lib/http.js';
import { newId } from '../../lib/ids.js';
import { loadZoomSettings, saveZoomSettings } from './settings.js';

/** "W-03/10/26-Sat-(85336395759)": one tab per webinar. Every other tab (settings, logs, the WA tab) is never read. */
export const WEBINAR_TAB = /^W-(\d{2})\/(\d{2})\/(\d{2})-[A-Za-z]{3}-\((\d+)\)$/;
/**
 * Google allows the CRM's account 60 reads a minute, shared with the Yes-press check (every minute) and sheet
 * sync: tabs are read one every 1.5 s, at most 40 a run (5 Oct 2026: 60 at once hit the limit).
 */
const TABS_PER_RUN = 40;
export const zoomPacing = { gapMs: 1500 };
const isQuota = (e: unknown) => /HTTP 429/.test((e as Error).message);
const INSERT_CHUNK = 1000;

const norm = (h: string) => h.toLowerCase().replace(/[^a-z0-9]/g, '');
const num = (v: string | undefined) => { const n = Number(String(v ?? '').replace(/[^\d.-]/g, '')); return v && Number.isFinite(n) ? Math.round(n) : null; };
const text = (v: string | undefined) => { const t = String(v ?? '').trim(); return t || null; };

export interface ParsedAttendee {
  rowNumber: number; name: string | null; email: string | null; phoneRaw: string | null; phoneE164: string | null; approval: string | null;
  present: boolean; minutes: number | null; timePercent: number | null; category: string | null; leadSource: string | null; registrationStatus: string | null;
  webinarTag: string | null; utmSource: string | null; utmMedium: string | null; utmCampaign: string | null; utmTerm: string | null; utmContent: string | null;
}
export interface ParsedTab { summary: { topic: string | null; durationMinutes: number | null; registrants: number | null; presents: number | null; absentees: number | null }; attendees: ParsedAttendee[] }

/**
 * A webinar tab: the summary (row 2, used only when its Id is this webinar's) and the registrant table under the
 * header row that names Name, Email and Attendance Status. Values are kept as written.
 */
export function parseWebinarTab(rows: string[][], zoomId: string): ParsedTab {
  const head = (rows[0] ?? []).map(norm), top = rows[1] ?? [];
  const at = (k: string) => top[head.indexOf(k)];
  const ownSummary = String(at('id') ?? '').replace(/\D/g, '') === zoomId;
  const h = rows.findIndex((r) => { const n = r.map(norm); return n.includes('name') && n.includes('email') && n.includes('attendancestatus'); });
  const cols = (rows[h] ?? []).map(norm);
  const c = (k: string) => cols.indexOf(k);
  const attendees: ParsedAttendee[] = h === -1 ? [] : rows.slice(h + 1).flatMap((r, i) => {
    const get = (k: string) => (c(k) === -1 ? undefined : r[c(k)]);
    if (!text(get('name')) && !text(get('email')) && !text(get('phonenumber'))) return [];
    const phoneRaw = text(get('phonenumber'));
    return [{
      rowNumber: h + 2 + i, name: text(get('name')), email: text(get('email')), phoneRaw, phoneE164: phoneRaw ? toE164(phoneRaw) : null,
      approval: text(get('status')), present: /^present$/i.test(String(get('attendancestatus') ?? '').trim()),
      minutes: num(get('durationminutes')), timePercent: num(get('timespend')), category: text(get('category')),
      leadSource: text(get('leadsource')), registrationStatus: text(get('registrationstatus')), webinarTag: text(get('webinartag')),
      utmSource: text(get('utmsource')), utmMedium: text(get('utmmedium')), utmCampaign: text(get('utmcampaign')), utmTerm: text(get('utmterm')), utmContent: text(get('utmcontent')),
    }];
  });
  return {
    summary: ownSummary
      ? { topic: text(at('topic')), durationMinutes: num(at('durationminutes')), registrants: num(at('registrants')), presents: num(at('presents')), absentees: num(at('absentees')) }
      : { topic: null, durationMinutes: null, registrants: attendees.length, presents: attendees.filter((a) => a.present).length, absentees: attendees.filter((a) => !a.present).length },
    attendees,
  };
}

async function google(app: FastifyInstance, path: string) {
  const client = await getGoogleSheetsClient(app);
  const res = await getFetch()(`${SHEETS_API}/${path}`, { headers: { authorization: `Bearer ${await client.getAccessToken()}` }, signal: AbortSignal.timeout(90_000) });
  if (!res.ok) throw new Error(`Zoom sheet read failed: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  return res.json() as Promise<unknown>;
}

export interface ZoomSyncResult { checkedAt: string; tabs: number; imported: number; unchanged: number; failed: number; left: number; errors: string[] }

/**
 * Imports webinar tabs that are new or whose row count changed since they were read; the rest are not
 * read at all. One request lists the tabs; each tab to import is one more.
 */
export async function syncZoomAttendance(app: FastifyInstance): Promise<ZoomSyncResult> {
  const s = await loadZoomSettings(app);
  const id = encodeURIComponent(s.spreadsheetId);
  const meta = await google(app, `${id}?fields=sheets.properties(sheetId,title,gridProperties.rowCount)`) as { sheets?: { properties: { sheetId: number; title: string; gridProperties?: { rowCount?: number } } }[] };
  const tabs = (meta.sheets ?? []).map((x) => x.properties).filter((p) => WEBINAR_TAB.test(p.title.trim()));
  const known = new Map(((await app.db.execute(sql`select sheet_gid, tab_row_count, status from zoom_webinars`)).rows as { sheet_gid: number; tab_row_count: number; status: string }[]).map((r) => [r.sheet_gid, r]));
  const todo = tabs.filter((p) => { const k = known.get(p.sheetId); return !k || k.status === 'failed' || k.tab_row_count !== (p.gridProperties?.rowCount ?? 0); });
  const out: ZoomSyncResult = { checkedAt: new Date().toISOString(), tabs: tabs.length, imported: 0, unchanged: tabs.length - todo.length, failed: 0, left: Math.max(0, todo.length - TABS_PER_RUN), errors: [] };
  for (const [i, p] of todo.slice(0, TABS_PER_RUN).entries()) {
    if (i) await new Promise((r) => setTimeout(r, zoomPacing.gapMs));
    const m = WEBINAR_TAB.exec(p.title.trim())!;
    const base = { sheetGid: p.sheetId, tabTitle: p.title, zoomId: m[4]!, webinarDate: `20${m[3]}-${m[2]}-${m[1]}`, tabRowCount: p.gridProperties?.rowCount ?? 0 };
    try {
      const j = await google(app, `${id}/values/${encodeURIComponent(`'${p.title.replace(/'/g, "''")}'!A1:X`)}?valueRenderOption=FORMATTED_VALUE`) as { values?: unknown[][] };
      const parsed = parseWebinarTab((j.values ?? []).map((r) => r.map((v) => String(v ?? ''))), base.zoomId);
      await store(app, base, parsed);
      out.imported++;
    } catch (err) {
      // Google says slow down: stop here, the rest is picked up at the next check. Not a failure of the tab.
      if (isQuota(err)) { out.left = todo.length - out.imported - out.failed; out.errors.push('Google read limit reached; the rest continues at the next check'); break; }
      out.failed++;
      out.errors.push(`${p.title}: ${(err as Error).message.slice(0, 200)}`);
      await app.db.insert(zoomWebinars).values({ id: newId(), ...base, tabRowCount: -1, status: 'failed', error: (err as Error).message.slice(0, 500) })
        .onConflictDoUpdate({ target: zoomWebinars.sheetGid, set: { status: 'failed', error: (err as Error).message.slice(0, 500), tabRowCount: -1, syncedAt: new Date() } });
    }
  }
  await saveZoomSettings(app, { lastRun: { ...out, ok: out.failed === 0 } });
  return out;
}

/** One webinar's rows replaced in a transaction, then matched to contacts by mobile, then by email. */
async function store(app: FastifyInstance, base: { sheetGid: number; tabTitle: string; zoomId: string; webinarDate: string; tabRowCount: number }, parsed: ParsedTab) {
  await app.db.transaction(async (tx) => {
    const status = parsed.attendees.length ? 'synced' : 'empty';
    const values = { ...base, ...parsed.summary, rows: parsed.attendees.length, status, error: null, syncedAt: new Date() };
    const [w] = await tx.insert(zoomWebinars).values({ id: newId(), ...values })
      .onConflictDoUpdate({ target: zoomWebinars.sheetGid, set: values }).returning({ id: zoomWebinars.id });
    await tx.delete(zoomAttendance).where(sql`${zoomAttendance.webinarId} = ${w!.id}`);
    for (let i = 0; i < parsed.attendees.length; i += INSERT_CHUNK) {
      await tx.insert(zoomAttendance).values(parsed.attendees.slice(i, i + INSERT_CHUNK).map((a) => ({ id: newId(), webinarId: w!.id, ...a, present: a.present ? 1 : 0 })));
    }
    await tx.execute(sql`update zoom_attendance a set contact_id = c.id from contacts c
      where a.webinar_id = ${w!.id} and a.phone_e164 is not null and c.phone_e164 = a.phone_e164 and c.deleted_at is null`);
    await tx.execute(sql`update zoom_attendance a set contact_id = c.id from contacts c
      where a.webinar_id = ${w!.id} and a.contact_id is null and a.email is not null and c.email = lower(trim(a.email)) and c.deleted_at is null`);
  });
}
