import { sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { z } from 'zod';
import { toE164 } from '@aoe/normaliser';
import { audit } from '../../lib/audit.js';
import { pgArray } from '../../lib/sql.js';
import type { usageLookupResponse, usageMarkResponse } from './schemas.js';

interface Found { phone_e164: string | null; whatsapp_e164: string | null; id: string; name: string | null; lead_source: string | null; lifecycle: string; suppressed_at: string | null; last_sent_at: string | null; last_label: string | null; sends_30: number; last_waba: string | null }

/** The sheet's numbers, normalised for matching only; the sheet keeps its own spelling. */
function normalise(phones: string[]) {
  const e164Of = new Map<string, string | null>();
  for (const p of phones) if (!e164Of.has(p)) e164Of.set(p, toE164(p));
  const valid = [...new Set([...e164Of.values()].filter((x): x is string => !!x))];
  return { e164Of, valid };
}

export function campaignUsageService(app: FastifyInstance) {
  const db = app.db;

  /** Each matched number → its contact, found by the contact's phone or its WhatsApp number. Customers win a tie. */
  async function findContacts(e164s: string[]): Promise<Map<string, Found>> {
    if (!e164s.length) return new Map();
    const res = await db.execute(sql`
      select c.phone_e164, c.whatsapp_e164, c.id, c.name, coalesce(nullif(c.lead_source, ''), c.primary_lead_source) as lead_source, c.lifecycle, c.suppressed_at,
             greatest(c.last_wa_export_at, s.last_sent_at) as last_sent_at, c.wa_batch_label as last_label,
             (select count(*)::int from contact_campaign_usage u where u.contact_id = c.id and u.used_at >= now() - interval '30 days') as sends_30,
             (select '+' || regexp_replace(wc.display_phone, '\\D', '', 'g') from external_messages m join whatsapp_connections wc on wc.id = m.connection_id
               where m.contact_id = c.id and wc.display_phone is not null order by m.last_event_at desc limit 1) as last_waba
      from contacts c left join contact_message_stats s on s.contact_id = c.id
      where (c.phone_e164 = any(${pgArray(e164s, 'text')}) or c.whatsapp_e164 = any(${pgArray(e164s, 'text')})) and c.deleted_at is null
      order by c.lifecycle = 'customer' desc, c.created_at asc`);
    const wanted = new Set(e164s);
    const out = new Map<string, Found>();
    for (const r of res.rows as unknown as Found[]) {
      for (const key of [r.phone_e164, r.whatsapp_e164]) if (key && wanted.has(key) && !out.has(key)) out.set(key, r);
    }
    return out;
  }

  /** Per number: whether it may be messaged and when it was last sent anything. */
  async function lookup(phones: string[]): Promise<z.infer<typeof usageLookupResponse>> {
    const { e164Of, valid } = normalise(phones);
    const found = await findContacts(valid);
    const counts = { ok: 0, unsubscribed: 0, customer: 0, notInCrm: 0, invalid: 0 };
    const rows = phones.map((phone) => {
      const e164 = e164Of.get(phone) ?? null;
      const c = e164 ? found.get(e164) : undefined;
      const status = !e164 ? 'invalid' : !c ? 'not_in_crm' : c.suppressed_at ? 'unsubscribed' : c.lifecycle === 'customer' ? 'customer' : 'ok';
      counts[status === 'not_in_crm' ? 'notInCrm' : status]++;
      return {
        phone, status, name: c?.name ?? null, leadSource: c?.lead_source ?? null,
        lastSentAt: c?.last_sent_at ? new Date(c.last_sent_at) : null, lastLabel: c?.last_label ?? null, sendsLast30Days: c?.sends_30 ?? 0, lastWabaNumber: c?.last_waba ?? null,
      } as const;
    });
    return { rows, counts };
  }

  /** Stamps every matched person with the send, the same mark a daily run leaves, so every rule sees it. */
  async function mark(body: { phones: string[]; label: string; sentAt?: Date | undefined }, req: FastifyRequest): Promise<z.infer<typeof usageMarkResponse>> {
    const when = body.sentAt ?? new Date();
    const { e164Of, valid } = normalise(body.phones);
    const found = await findContacts(valid);
    const invalid = [...e164Of.values()].filter((x) => x === null).length;
    const unsubscribedPhones = [...e164Of.entries()].filter(([, e]) => e && found.get(e)?.suppressed_at).map(([p]) => p);
    const ids = [...new Set([...found.values()].map((c) => c.id))];
    let marked = 0;
    if (ids.length) {
      const r = await db.execute(sql`
        insert into contact_campaign_usage (contact_id, kind, batch_label, used_at)
        select id, 'whatsapp_export', ${body.label}, ${when} from unnest(${pgArray(ids, 'uuid')}) as t(id)
        where not exists (select 1 from contact_campaign_usage u where u.contact_id = t.id and u.batch_label = ${body.label} and u.used_at::date = ${when}::date)
        on conflict do nothing returning id`);
      marked = r.rows.length;
      await db.execute(sql`
        update contacts c set wa_export_count = u.n, last_wa_export_at = u.last_at, wa_batch_label = u.label
        from (
          select contact_id, count(*)::int as n, max(used_at) as last_at, (array_agg(batch_label order by used_at desc))[1] as label
          from contact_campaign_usage where kind = 'whatsapp_export' and contact_id = any(${pgArray(ids, 'uuid')}) group by contact_id
        ) u where c.id = u.contact_id`);
    }
    const result = { marked, alreadyMarked: ids.length - marked, unsubscribed: unsubscribedPhones.length, notInCrm: valid.length - found.size, invalid, unsubscribedPhones };
    await audit(db, req, { action: 'campaign_usage.mark', entityType: 'campaign_usage', entityId: body.label, changes: { after: { label: body.label, sentAt: when, phones: body.phones.length, ...result, unsubscribedPhones: undefined } } });
    return result;
  }

  return { lookup, mark };
}
