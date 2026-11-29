import { eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { integrationSettings } from '@aoe/db';
import type { PaymentsSummary } from './summary.js';

export const PAYMENTS_DISPLAY_KEY = 'payments_display';

/** Figures the owner sets by hand on the showcase copy; null shows the real one. */
export const paymentsDisplay = z.object({
  leads: z.number().int().min(0).max(100_000_000).nullable().default(null),
  customers: z.number().int().min(0).max(100_000_000).nullable(),
  payments: z.number().int().min(0).max(100_000_000).nullable(),
  amount: z.number().min(0).max(1e12).nullable(),
});
export type PaymentsDisplay = z.infer<typeof paymentsDisplay>;
const EMPTY: PaymentsDisplay = { leads: null, customers: null, payments: null, amount: null };

export async function loadPaymentsDisplay(app: FastifyInstance): Promise<PaymentsDisplay> {
  const [r] = await app.db.select().from(integrationSettings).where(eq(integrationSettings.key, PAYMENTS_DISPLAY_KEY)).limit(1);
  return { ...EMPTY, ...((r?.config as Partial<PaymentsDisplay> | undefined) ?? {}) };
}

export async function savePaymentsDisplay(app: FastifyInstance, next: PaymentsDisplay): Promise<PaymentsDisplay> {
  await app.db.insert(integrationSettings).values({ key: PAYMENTS_DISPLAY_KEY, config: next })
    .onConflictDoUpdate({ target: integrationSettings.key, set: { config: next, updatedAt: new Date() } });
  return next;
}

/** The set figures, with the month, source and programme bars scaled to match so they still add up. */
export function applyPaymentsDisplay(s: PaymentsSummary, d: PaymentsDisplay): PaymentsSummary {
  const amountBy = d.amount !== null && s.amount > 0 ? d.amount / s.amount : 1;
  const countBy = d.payments !== null && s.payments > 0 ? d.payments / s.payments : 1;
  const scale = <T extends { payments: number; amount: number }>(r: T): T => ({ ...r, payments: Math.round(r.payments * countBy), amount: Math.round(r.amount * amountBy) });
  return {
    amount: d.amount ?? s.amount, payments: d.payments ?? s.payments, customers: d.customers ?? s.customers,
    bySource: s.bySource.map(scale), byProgramme: s.byProgramme.map(scale), byMonth: s.byMonth.map(scale),
  };
}

/** The Overview's lead and customer tiles read contact_counts: the set figures go there, after every recount too. */
export async function applyCountsDisplay(app: FastifyInstance): Promise<void> {
  if (!app.config.SHOWCASE) return;
  const d = await loadPaymentsDisplay(app);
  for (const [lifecycle, n] of [['lead', d.leads], ['customer', d.customers]] as const) {
    if (n !== null) await app.db.execute(sql`update contact_counts set count = ${n}, updated_at = now() where lifecycle = ${lifecycle}`);
  }
}
