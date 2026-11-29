import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { integrationSettings } from '@aoe/db';

export const YES_SETTINGS_KEY = 'webinar_yes_sync';

/** Where the check reads from (futureTab is no longer read). mode "report" only lists who is missing; "send" (needs webhookUrl) registers them. */
export interface YesSettings {
  enabled: boolean;
  mode: 'report' | 'send';
  spreadsheetId: string;
  leadsTab: string;
  currentTab: string;
  futureTab: string;
  webhookUrl: string | null;
  /** The current tag's press window, kept so the next tag starts where this one ended. */
  window?: { tag: string; from: string; to: string } | null;
  /** The last scheduled or manual check, so a failure stays visible on the page. */
  lastRun?: { at: string; ok: boolean; error: string | null; tags: unknown[]; delivery?: { sent: number; failed: number } | null } | null;
}

export const DEFAULT_YES_SETTINGS: YesSettings = {
  enabled: true,
  mode: 'report',
  spreadsheetId: 'YOUR_GOOGLE_SHEET_ID',
  leadsTab: 'Master Leads Data',
  currentTab: 'Current Webinar',
  futureTab: 'Future Webinar',
  webhookUrl: null,
};

export async function loadYesSettings(app: FastifyInstance): Promise<YesSettings> {
  const [row] = await app.db.select().from(integrationSettings).where(eq(integrationSettings.key, YES_SETTINGS_KEY)).limit(1);
  return { ...DEFAULT_YES_SETTINGS, ...((row?.config as Partial<YesSettings> | undefined) ?? {}) };
}

export async function saveYesSettings(app: FastifyInstance, patch: Partial<YesSettings>): Promise<YesSettings> {
  const next = { ...(await loadYesSettings(app)), ...patch };
  await app.db.insert(integrationSettings).values({ key: YES_SETTINGS_KEY, config: next })
    .onConflictDoUpdate({ target: integrationSettings.key, set: { config: next, updatedAt: new Date() } });
  return next;
}
