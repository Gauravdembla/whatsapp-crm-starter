import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

const slice = z.object({ name: z.string(), payments: z.number(), amount: z.number() });
export const paymentsSummaryDto = z.object({
  amount: z.number().describe('Rupees collected, captured payments only'), payments: z.number(), customers: z.number(),
  bySource: z.array(slice).describe('By payment provider (Razorpay, TagMango, Gpay…)'),
  byProgramme: z.array(slice).describe('By product, spellings that differ only in case or spaces counted together'),
  byMonth: z.array(z.object({ month: z.string(), payments: z.number(), amount: z.number() })).describe('Last 12 months, oldest first, IST'),
});
export type PaymentsSummary = z.infer<typeof paymentsSummaryDto>;

type Row = { name: string; payments: number; amount: number };
const num = (rows: Row[]) => rows.map((r) => ({ name: r.name, payments: Number(r.payments), amount: Number(r.amount) }));

/** Totals for the Overview: everything captured, by provider, by programme and by month (the owner, 29 Oct 2026). */
export async function paymentsSummary(app: FastifyInstance): Promise<PaymentsSummary> {
  const ex = async <T,>(q: ReturnType<typeof sql>) => (await app.db.execute(q)).rows as T[];
  const [tot] = await ex<{ amount: string; payments: string; customers: string }>(sql`
    select coalesce(sum(amount), 0) amount, count(*) payments, count(distinct contact_id) customers from payments where status = 'captured'`);
  const bySource = await ex<Row>(sql`
    select provider::text name, count(*) payments, sum(amount) amount from payments where status = 'captured' group by 1 order by 3 desc`);
  const byProgramme = await ex<Row>(sql`
    select (array_agg(product order by paid_at desc))[1] name, count(*) payments, sum(amount) amount from payments
    where status = 'captured' and coalesce(trim(product), '') <> '' group by lower(regexp_replace(trim(product), '[[:space:]]+', ' ', 'g')) order by 3 desc limit 12`);
  const byMonth = await ex<{ month: string; payments: string; amount: string }>(sql`
    select to_char(date_trunc('month', paid_at at time zone 'Asia/Kolkata'), 'YYYY-MM') as month, count(*) payments, sum(amount) amount from payments
    where status = 'captured' and paid_at >= date_trunc('month', now() at time zone 'Asia/Kolkata') - interval '11 months' group by 1 order by 1`);
  return {
    amount: Number(tot?.amount ?? 0), payments: Number(tot?.payments ?? 0), customers: Number(tot?.customers ?? 0),
    bySource: num(bySource), byProgramme: num(byProgramme),
    byMonth: byMonth.map((m) => ({ month: m.month, payments: Number(m.payments), amount: Number(m.amount) })),
  };
}
