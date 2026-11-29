import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { integrationSettings } from '@aoe/db';

export const TMC_SETTINGS_KEY = 'tmc_campaign_data';

/**
 * Where a run's rows go besides the sheet: tmc's bulk endpoint, the one the owner's Apps Script posted to (no key needed).
 * Deleting (15 Oct 2026) uses tmc's bulkdelete, which needs a key; the key lives in secret_enc, never in config.
 */
export interface TmcSettings {
  enabled: boolean; url: string; chunkSize: number; parallel: number;
  /** Replace a batch's rows on re-upload and clear campaigns older than clearAfterDays. Needs the delete key. */
  deleteEnabled: boolean; deleteUrl: string; clearAfterDays: number;
}

export const DEFAULT_TMC_SETTINGS: TmcSettings = {
  enabled: false, url: 'https://legacy.example.com/api/campaigndata/bulkcreate', chunkSize: 500, parallel: 5,
  deleteEnabled: false, deleteUrl: 'https://legacy.example.com/api/campaigndata/bulkdelete', clearAfterDays: 2,
};

async function row(app: FastifyInstance) {
  const [r] = await app.db.select().from(integrationSettings).where(eq(integrationSettings.key, TMC_SETTINGS_KEY)).limit(1);
  return r ?? null;
}

export async function loadTmcSettings(app: FastifyInstance): Promise<TmcSettings> {
  const r = await row(app);
  return { ...DEFAULT_TMC_SETTINGS, ...((r?.config as Partial<TmcSettings> | undefined) ?? {}) };
}

/** The bulkdelete key, decrypted for a call; null when none is saved. Never returned by a route. */
export async function loadTmcDeleteKey(app: FastifyInstance): Promise<string | null> {
  const r = await row(app);
  return r?.secretEnc ? app.cipher.decrypt(r.secretEnc) : null;
}

export async function saveTmcSettings(app: FastifyInstance, patch: Partial<TmcSettings>, deleteKey?: string): Promise<TmcSettings> {
  const next = { ...(await loadTmcSettings(app)), ...patch };
  const secret = deleteKey ? { secretEnc: app.cipher.encrypt(deleteKey) } : {};
  await app.db.insert(integrationSettings).values({ key: TMC_SETTINGS_KEY, config: next, ...secret })
    .onConflictDoUpdate({ target: integrationSettings.key, set: { config: next, updatedAt: new Date(), ...secret } });
  return next;
}
