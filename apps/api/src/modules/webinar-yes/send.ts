import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { getFetch, truncate } from '../../lib/http.js';
import { pgArray } from '../../lib/sql.js';

/** A failed send is tried again after 5, 10, 15 and 20 minutes: this many attempts in all. */
export const MAX_ATTEMPTS = 5;
/** the owner (4 Oct 2026): someone still missing from Master Leads Data 5 minutes after pressing yes is sent. */
export const SEND_AFTER_MS = 5 * 60_000;
const BATCH = 500;
const CONCURRENCY = 5;

interface Pending { id: string; phone_e164: string; webinar_tag: string; pressed_at: string; name: string | null; email: string | null; waba: string | null }

/** What the registration webhook receives for one person (the owner, 4 Oct 2026). Mobile and the WABA number that got the press as 91XXXXXXXXXX. */
export function yesPayload(r: Pending) {
  const full = (r.name ?? '').trim().replace(/\s+/g, ' ');
  const [first = '', ...rest] = full ? full.split(' ') : [];
  // India time as Master Leads Data writes its Timestamp: 02-05-2026 19:34:42.
  const [d, t] = new Date(new Date(r.pressed_at).getTime() + 330 * 60_000).toISOString().slice(0, 19).split('T') as [string, string];
  return { full_name: full, first_name: first, last_name: rest.join(' '), email: r.email ?? '', mobile: r.phone_e164.replace(/^\+/, ''), waba_number: (r.waba ?? '').replace(/\D/g, ''), webinar_tag: r.webinar_tag, pressed_at: `${d.split('-').reverse().join('-')} ${t}` };
}

async function post(url: string, body: unknown): Promise<{ ok: boolean; status: number | null; error: string | null }> {
  try {
    const res = await getFetch()(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) });
    if (res.ok) return { ok: true, status: res.status, error: null };
    return { ok: false, status: res.status, error: `HTTP ${res.status} ${truncate(await res.text().catch(() => ''), 200)}`.trim() };
  } catch (err) {
    return { ok: false, status: null, error: (err as Error).name === 'TimeoutError' ? 'The webhook did not answer within 20 seconds' : `Could not reach the webhook address (${(err as Error).message.slice(0, 160)})` };
  }
}

/**
 * Sends missing people (or the given rows) to the webhook, each once. Sent rows keep their sent time;
 * failures keep the reason, shown on the Yes-press check page, and are retried up to MAX_ATTEMPTS.
 */
export interface SendWindow { tag: string; from: string | Date; to: string | Date; sendUntil?: string | Date }

/**
 * `windows` (the check's current and next webinar) limits automatic sends to presses inside their own tag's
 * window, so a row filed under the wrong tag is never sent. Chosen `ids` are sent as they are.
 */
export async function sendMissing(app: FastifyInstance, url: string, opts: { ids?: string[]; windows?: SendWindow[] }): Promise<{ sent: number; failed: number }> {
  const { ids } = opts;
  // Registration for a webinar closes 40 minutes after it starts: after that nothing is sent for its tag.
  const now = Date.now();
  const windows = (opts.windows ?? []).filter((w) => w.sendUntil && new Date(w.sendUntil).getTime() > now);
  if (!ids && !windows.length) return { sent: 0, failed: 0 };
  const inWindow = sql.join(windows.map((w) => sql`(w.webinar_tag = ${w.tag} and w.pressed_at >= ${new Date(w.from)} and w.pressed_at < ${new Date(w.sendUntil!)})`), sql` or `);
  const r = await app.db.execute(sql`
    select w.id, w.phone_e164, w.webinar_tag, w.pressed_at, c.name, c.email, k.display_phone as waba
    from webinar_yes_checks w left join contacts c on c.id = w.contact_id left join whatsapp_connections k on k.id = w.connection_id
    where w.status in ('missing', 'failed') and w.attempts < ${MAX_ATTEMPTS}
      and ${ids ? sql`w.id = any(${pgArray(ids, 'uuid')})` : sql`(${inWindow}) and w.pressed_at <= now() - ${sql.raw(String(SEND_AFTER_MS / 1000))} * interval '1 second'
        and (w.last_attempt_at is null or w.last_attempt_at <= now() - w.attempts * ${sql.raw(String(SEND_AFTER_MS / 1000))} * interval '1 second')`}
    order by w.pressed_at limit ${BATCH}`);
  const rows = r.rows as unknown as Pending[];
  let sent = 0, failed = 0;
  for (let i = 0; i < rows.length; i += CONCURRENCY) {
    await Promise.all(rows.slice(i, i + CONCURRENCY).map(async (row) => {
      const out = await post(url, yesPayload(row));
      if (out.ok) sent++; else failed++;
      await app.db.execute(sql`update webinar_yes_checks set attempts = attempts + 1, last_attempt_at = now(), response_status = ${out.status}, last_error = ${out.error},
        status = ${out.ok ? 'sent' : 'failed'}, sent_at = case when ${out.ok} then now() else sent_at end where id = ${row.id}`);
    }));
  }
  return { sent, failed };
}
