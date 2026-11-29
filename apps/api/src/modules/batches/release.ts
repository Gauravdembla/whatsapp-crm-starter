import { sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { audit } from '../../lib/audit.js';
import { conflict, notFound } from '../../lib/errors.js';
import { pgArray } from '../../lib/sql.js';

const CHUNK = 5_000;
/** Messages of a run go out the next morning; anything later than this after the run was made is another send. */
const SEND_WINDOW_HOURS = 36;
/** Before this, the run's messages may still be going out, so "not sent" only means "not sent yet" (7 Oct 2026). */
export const RELEASE_AFTER_HOURS = 20;
/** Runs being released right now, so a second press waits for the first instead of repeating it. */
const releasing = new Set<string>();

export interface ReleaseCounts { members: number; sent: number; notSent: number; batchesWithNotSent: number; released: number }

/**
 * People in a run whose message never went out (the owner, 7 Oct 2026: 48 batches of 6 Oct stopped when their numbers
 * ran out of balance). Releasing removes that run's send record from them and restores their earlier last-sent
 * date and count, so they can be messaged again; the member row is kept, marked released.
 */
export async function releaseUnsent(app: FastifyInstance, runId: string, apply: boolean, req: FastifyRequest | null): Promise<ReleaseCounts> {
  if (!apply) return countOrRelease(app, runId, false, req);
  if (releasing.has(runId)) throw conflict('release_running', 'This run is already being released. Wait a minute and refresh the page.');
  releasing.add(runId);
  try { return await countOrRelease(app, runId, true, req); } finally { releasing.delete(runId); }
}

async function countOrRelease(app: FastifyInstance, runId: string, apply: boolean, req: FastifyRequest | null): Promise<ReleaseCounts> {
  const [run] = (await app.db.execute(sql`select id, created_at from batch_runs where id = ${runId}`)).rows as { id: string; created_at: string }[];
  if (!run) throw notFound('Run not found');
  const from = new Date(run.created_at), to = new Date(from.getTime() + SEND_WINDOW_HOURS * 3_600_000);
  const rows = (await app.db.execute(sql`
    select m.batch_id, m.contact_id, m.phone_e164, b.label, m.released_at is not null as released,
      exists (select 1 from external_messages e where e.phone_e164 = m.phone_e164 and e.sent_at >= ${from} and e.sent_at < ${to}) as sent
    from batches b join batch_members m on m.batch_id = b.id where b.run_id = ${runId}`)).rows as { batch_id: string; contact_id: string | null; phone_e164: string; label: string; released: boolean; sent: boolean }[];
  const notSent = rows.filter((r) => !r.sent && !r.released);
  const counts: ReleaseCounts = {
    members: rows.length, sent: rows.filter((r) => r.sent).length, notSent: notSent.length,
    batchesWithNotSent: new Set(notSent.map((r) => r.batch_id)).size, released: rows.filter((r) => r.released).length,
  };
  if (!apply || !notSent.length) return counts;
  const opens = new Date(from.getTime() + RELEASE_AFTER_HOURS * 3_600_000);
  if (Date.now() < opens.getTime()) throw conflict('release_too_early', `This run may still be sending. People who were not sent can be released from ${opens.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })}.`);
  const labels = pgArray([...new Set(rows.map((r) => r.label))], 'text');
  for (let i = 0; i < notSent.length; i += CHUNK) {
    const part = notSent.slice(i, i + CHUNK);
    const ids = pgArray(part.map((r) => r.contact_id).filter((x): x is string => !!x), 'uuid');
    await app.db.transaction(async (tx) => {
      await tx.execute(sql`delete from contact_campaign_usage where contact_id = any(${ids}) and batch_label = any(${labels})`);
      await tx.execute(sql`
        update contacts c set wa_export_count = s.cnt, last_wa_export_at = s.last_at, wa_batch_label = s.label
        from (select x.id, coalesce(u.cnt, 0)::int as cnt, u.last_at, u.label from unnest(${ids}) as x(id)
          left join lateral (select count(*) as cnt, max(used_at) as last_at, (array_agg(batch_label order by used_at desc, id desc))[1] as label
            from contact_campaign_usage where contact_id = x.id) u on true) s
        where c.id = s.id`);
      await tx.execute(sql`update batch_members m set released_at = now() from unnest(${pgArray(part.map((r) => r.batch_id), 'uuid')}, ${pgArray(part.map((r) => r.phone_e164), 'text')}) as x(b, p)
        where m.batch_id = x.b and m.phone_e164 = x.p`);
    });
  }
  const after = { ...counts, notSent: 0, batchesWithNotSent: 0, released: counts.released + notSent.length };
  await audit(app.db, req, { action: 'batch_run.release_unsent', entityType: 'batch_run', entityId: runId, changes: { before: counts, after } });
  return after;
}
