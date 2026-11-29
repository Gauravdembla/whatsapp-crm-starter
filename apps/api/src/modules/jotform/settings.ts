import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { integrationSettings } from '@aoe/db';

export const JOTFORM_SETTINGS_KEY = 'jotform';

/** What a recorded payment carries; each field is mapped to one question of the owner's JotForm payment form. */
export const PAYMENT_FIELDS = ['name', 'phone', 'email', 'amount', 'paidAt', 'source', 'paymentId', 'product', 'notes'] as const;
export type PaymentField = (typeof PAYMENT_FIELDS)[number];
export type Mapping = Partial<Record<PaymentField, string>>;

/**
 * the owner (19 Oct 2026): a payment seen on GPay is recorded through his JotForm form, the same form the team
 * fills by hand, so it lands in the payments sheet's Sheet1 as every payment does. The API key lives in secret_enc.
 */
export interface JotformSettings { formId: string; apiBase: string; mapping: Mapping }

export const DEFAULT_JOTFORM_SETTINGS: JotformSettings = { formId: '220103042730114', apiBase: 'https://api.jotform.com', mapping: {} };

async function row(app: FastifyInstance) {
  const [r] = await app.db.select().from(integrationSettings).where(eq(integrationSettings.key, JOTFORM_SETTINGS_KEY)).limit(1);
  return r ?? null;
}

export async function loadJotformSettings(app: FastifyInstance): Promise<JotformSettings> {
  const r = await row(app);
  const stored = (r?.config as Partial<JotformSettings> | undefined) ?? {};
  return { ...DEFAULT_JOTFORM_SETTINGS, ...stored, mapping: stored.mapping ?? {} };
}

/** The API key, decrypted for a call; null when none is saved. Never returned by a route, never logged. */
export async function loadJotformKey(app: FastifyInstance): Promise<string | null> {
  const r = await row(app);
  return r?.secretEnc ? app.cipher.decrypt(r.secretEnc) : null;
}

export async function saveJotformSettings(app: FastifyInstance, patch: Partial<JotformSettings>, apiKey?: string, updatedBy: string | null = null): Promise<JotformSettings> {
  const next = { ...(await loadJotformSettings(app)), ...patch };
  const secret = apiKey ? { secretEnc: app.cipher.encrypt(apiKey) } : {};
  await app.db.insert(integrationSettings).values({ key: JOTFORM_SETTINGS_KEY, config: next, updatedBy, updatedAt: new Date(), ...secret })
    .onConflictDoUpdate({ target: integrationSettings.key, set: { config: next, updatedBy, updatedAt: new Date(), ...secret } });
  return next;
}
