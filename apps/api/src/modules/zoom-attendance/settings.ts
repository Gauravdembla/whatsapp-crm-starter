import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { integrationSettings } from '@aoe/db';

export const ZOOM_SETTINGS_KEY = 'zoom_attendance_sync';

export interface ZoomSettings {
  enabled: boolean;
  spreadsheetId: string;
  /** The last automatic or manual sync, so a failure stays visible on the Attendance page. */
  lastRun?: { checkedAt: string; ok: boolean; tabs: number; imported: number; unchanged: number; failed: number; left: number; errors: string[] } | null;
}

export const DEFAULT_ZOOM_SETTINGS: ZoomSettings = {
  enabled: true,
  // "Zoom Fetch ( 2026 Webinar Data Sheet )", filled after each webinar by the team's automation (the owner, 5 Oct 2026).
  spreadsheetId: '1UoNRnz_-Z3IvHv9l43NcjnlvVcjbeIw8mCG3umjATDI',
};

export async function loadZoomSettings(app: FastifyInstance): Promise<ZoomSettings> {
  const [row] = await app.db.select().from(integrationSettings).where(eq(integrationSettings.key, ZOOM_SETTINGS_KEY)).limit(1);
  return { ...DEFAULT_ZOOM_SETTINGS, ...((row?.config as Partial<ZoomSettings> | undefined) ?? {}) };
}

export async function saveZoomSettings(app: FastifyInstance, patch: Partial<ZoomSettings>): Promise<ZoomSettings> {
  const next = { ...(await loadZoomSettings(app)), ...patch };
  await app.db.insert(integrationSettings).values({ key: ZOOM_SETTINGS_KEY, config: next })
    .onConflictDoUpdate({ target: integrationSettings.key, set: { config: next, updatedAt: new Date() } });
  return next;
}
