import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { z } from 'zod';
import { badRequest, notFound } from '../../lib/errors.js';
import type { dataUsageDto, runDataUsedDto } from './schemas.js';

const IST = 'Asia/Kolkata';
const MAX_DAYS = 92;

/** Which data set a run member counts under: the contact's lead source, then the primary one. */
const SOURCE = sql`coalesce(nullif(c.lead_source, ''), nullif(c.primary_lead_source, ''), case when c.id is null then '(not in the CRM)' else '(no lead source)' end)`;

interface AudienceInclude { leadSources?: string[]; leadSourceQuotas?: { source: string; limit: number }[] }

export function reportsService(app: FastifyInstance) {
  const db = app.db;

  /** The run's people grouped by data set, with every chosen set listed even when it gave nobody. */
  async function runDataUsed(runId: string): Promise<z.infer<typeof runDataUsedDto>> {
    const run = (await db.execute(sql`select id, run_label, audience from batch_runs where id = ${runId}`)).rows[0] as { id: string; run_label: string | null; audience: { include?: AudienceInclude } | null } | undefined;
    if (!run) throw notFound('Batch run');
    const res = await db.execute(sql`
      select ${SOURCE} as lead_source, count(*)::int as people
      from batches b join batch_members m on m.batch_id = b.id left join contacts c on c.id = m.contact_id
      where b.run_id = ${runId} and m.released_at is null group by 1 order by 2 desc`);
    const counted = res.rows as { lead_source: string; people: number }[];
    const include = run.audience?.include ?? {};
    const quotas = new Map((include.leadSourceQuotas ?? []).map((q) => [q.source, q.limit]));
    const chosen = new Set([...(include.leadSources ?? []), ...quotas.keys()]);
    const rows = counted.map((r) => ({ leadSource: r.lead_source, people: r.people, chosen: chosen.has(r.lead_source), requested: quotas.get(r.lead_source) ?? null }));
    for (const s of chosen) if (!rows.some((r) => r.leadSource === s)) rows.push({ leadSource: s, people: 0, chosen: true, requested: quotas.get(s) ?? null });
    return { runId: run.id, runLabel: run.run_label, total: counted.reduce((n, r) => n + r.people, 0), rows };
  }

  /** People reserved per IST day and data set, for every run created in the window. */
  async function dataUsage(q: { from: string; to: string }): Promise<z.infer<typeof dataUsageDto>> {
    const from = new Date(`${q.from}T00:00:00+05:30`);
    const to = new Date(`${q.to}T00:00:00+05:30`);
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) throw badRequest('Dates must be YYYY-MM-DD');
    const days = Math.round((to.getTime() - from.getTime()) / 86_400_000) + 1;
    if (days < 1) throw badRequest('"to" must not be before "from"');
    if (days > MAX_DAYS) throw badRequest(`At most ${MAX_DAYS} days at a time`);
    const end = new Date(to.getTime() + 86_400_000);
    const res = await db.execute(sql`
      select to_char(r.created_at at time zone ${IST}, 'YYYY-MM-DD') as day, r.id as run_id, r.run_label, ${SOURCE} as lead_source, count(*)::int as people
      from batch_runs r join batches b on b.run_id = r.id join batch_members m on m.batch_id = b.id left join contacts c on c.id = m.contact_id
      where r.created_at >= ${from} and r.created_at < ${end} and m.released_at is null
      group by 1, 2, 3, 4 order by 1 desc, 5 desc`);
    const rows = res.rows as { day: string; run_id: string; run_label: string | null; lead_source: string; people: number }[];
    const byDay = new Map<string, { runs: Map<string, { runId: string; runLabel: string | null; people: number }>; sources: Map<string, number> }>();
    for (const r of rows) {
      const d = byDay.get(r.day) ?? { runs: new Map(), sources: new Map() };
      const run = d.runs.get(r.run_id) ?? { runId: r.run_id, runLabel: r.run_label, people: 0 };
      run.people += r.people;
      d.runs.set(r.run_id, run);
      d.sources.set(r.lead_source, (d.sources.get(r.lead_source) ?? 0) + r.people);
      byDay.set(r.day, d);
    }
    const out = [...byDay.entries()].map(([day, d]) => ({
      day,
      total: [...d.sources.values()].reduce((n, x) => n + x, 0),
      runs: [...d.runs.values()],
      rows: [...d.sources.entries()].map(([leadSource, people]) => ({ leadSource, people })).sort((a, b) => b.people - a.people),
    }));
    return { from: q.from, to: q.to, total: out.reduce((n, d) => n + d.total, 0), days: out };
  }

  return { runDataUsed, dataUsage };
}
