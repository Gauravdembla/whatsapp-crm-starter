import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { integrationSettings } from '@aoe/db';
import type { RegistryResult } from './registry.js';

export const WABA_SETTINGS_KEY = 'waba_registry';

export interface WabaSettings {
  enabled: boolean;
  spreadsheetId: string;
  teamTab: string;
  cloudTab: string;
  /** BM name → Meta token (issued by Meta, not com.bot); read when Meta is asked, never stored by the CRM. */
  tokensTab: string;
  graphVersion: string;
  /** BMs and channel groups never used for campaigns (the owner, 6 Oct 2026): IC is the inner-community channel. BM01 is paused from 7 Oct 2026 until he says. VS1 was blocked on 15 Oct, allowed again on 20 Oct and taken out again on 13 Nov 2026 until he says; BM11 was allowed again on 20 Oct, banned on 29 Oct and allowed again on 3 Nov 2026 for its GREEN numbers only (GREEN_ONLY_BMS in planner/waba.ts); BGD was allowed on 21 Oct and banned again on 25 Oct 2026, and BM15 was restricted by Meta on 25 Oct 2026, both out until he says; numbers named in a Meta notice stay out through the do-not-use zone. */
  excludedBms: string[];
  lastRun?: RegistryResult | null;
}

export const DEFAULT_WABA_SETTINGS: WabaSettings = {
  enabled: true,
  // "WABA Details" (the owner's sheet of every number, BM and token), shared with the CRM's account on 6 Oct 2026.
  spreadsheetId: '11t2Mm9KxC2nm1reCT3BkI7fvWZ2hRji6liJ9TjRWgWU',
  teamTab: 'Wa.Team ( V2 ) WABA',
  cloudTab: 'Wa.Cloud WABA',
  tokensTab: 'BM Access tokens',
  graphVersion: 'v21.0',
  excludedBms: ['BM01', 'BM03', 'BM05', 'BM09', 'BM12', 'BM15', 'BM16', 'BGD', 'IC', 'LEC', 'VS1'],
};

export async function loadWabaSettings(app: FastifyInstance): Promise<WabaSettings> {
  const [row] = await app.db.select().from(integrationSettings).where(eq(integrationSettings.key, WABA_SETTINGS_KEY)).limit(1);
  const stored = (row?.config as Partial<WabaSettings> | undefined) ?? {};
  // A BM added to the code's list applies even when an older list was saved with the settings.
  const excludedBms = [...new Set([...DEFAULT_WABA_SETTINGS.excludedBms, ...(stored.excludedBms ?? [])])];
  return { ...DEFAULT_WABA_SETTINGS, ...stored, excludedBms };
}

/**
 * Only what was stored before plus the patch is written, never the merged defaults: a `lastRun` write used to persist the
 * unioned excludedBms, so a BM lifted from the code's list stayed blocked by the saved copy (BM11 and VS1, 20 Oct 2026).
 */
export async function saveWabaSettings(app: FastifyInstance, patch: Partial<WabaSettings>): Promise<WabaSettings> {
  const [row] = await app.db.select().from(integrationSettings).where(eq(integrationSettings.key, WABA_SETTINGS_KEY)).limit(1);
  const config = { ...((row?.config as Partial<WabaSettings> | undefined) ?? {}), ...patch };
  await app.db.insert(integrationSettings).values({ key: WABA_SETTINGS_KEY, config })
    .onConflictDoUpdate({ target: integrationSettings.key, set: { config, updatedAt: new Date() } });
  return loadWabaSettings(app);
}
