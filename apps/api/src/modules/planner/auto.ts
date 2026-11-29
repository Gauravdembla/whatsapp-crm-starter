import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, eq, isNull, lt, ne } from 'drizzle-orm';
import { integrationSettings, plannerPlans } from '@aoe/db';
import { audit } from '../../lib/audit.js';
import { ddmmyyyy, plannerService } from './service.js';
import { readCurrentWebinar } from '../webinar-yes/check.js';
import { parseTimeLabel, webinarTimeLabel } from './time.js';
import { autoPlanSettings, type AutoPlanSettings } from './schemas.js';

export const PLANNER_AUTO_KEY = 'planner_auto';
/** When the job in jobs/planner-auto.ts runs. Shown on the page; changing it needs CRM Build. */
export const AUTO_PLAN_TIME = 'every hour at :35';
/** A plan is built once the webinar is this close, so it sees the latest sends, ratings and sales. */
const WITHIN_HOURS = 12;
/** A plan for the same day whose time is this close to the sheet's is the same webinar (a hand-made "11 AM" for a sheet "11:30 AM"). */
const SAME_WEBINAR_MINUTES = 180;

export interface AutoPlanRun { at: string; sheetTab: string; planId: string | null; skipped: string | null; error: string | null; removed?: number; note?: string | null }
export interface AutoPlanState { settings: AutoPlanSettings; time: string; lastRun: AutoPlanRun | null }

export const istToday = (now = new Date()) => now.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const istDate = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
export { parseTimeLabel, webinarTimeLabel } from './time.js';

/**
 * Which webinar to plan: the upcoming one from the scheduler sheet's Current Webinar tab (the owner, 13 Oct 2026: the
 * time varies, so it is not fixed in the settings); the saved time is only the fallback when the sheet cannot be read.
 */
async function upcomingWebinar(app: FastifyInstance, now: Date, fallbackTime: string): Promise<{ targetDate: string; webinarTime: string; start: Date; note: string | null }> {
  const today = istToday(now);
  const fallback = (why: string) => {
    const minutes = parseTimeLabel(fallbackTime) ?? 11 * 60;
    const start = new Date(Date.parse(`${today}T00:00:00+05:30`) + minutes * 60_000);
    return { targetDate: today, webinarTime: fallbackTime, start, note: `${why}, so today's ${fallbackTime} was used` };
  };
  try {
    const { start } = await readCurrentWebinar(app);
    const targetDate = istDate(start), webinarTime = webinarTimeLabel(start);
    if (targetDate < today) return fallback(`The Current Webinar sheet still shows ${ddmmyyyy(targetDate)} ${webinarTime}`);
    return { targetDate, webinarTime, start, note: `${ddmmyyyy(targetDate)} ${webinarTime} from the Current Webinar sheet` };
  } catch (err) { return fallback(`The Current Webinar sheet could not be read (${(err as Error).message.slice(0, 160)})`); }
}

/** A plan for that day whose time is close to the webinar's: the same webinar, however the tab was named. */
async function existingPlanFor(app: FastifyInstance, targetDate: string, webinarTime: string) {
  const plans = await app.db.select({ id: plannerPlans.id, sheetTab: plannerPlans.sheetTab, settings: plannerPlans.settings }).from(plannerPlans)
    .where(and(eq(plannerPlans.targetDate, targetDate), isNull(plannerPlans.deletedAt), ne(plannerPlans.status, 'discarded'))).orderBy(plannerPlans.createdAt);
  const want = parseTimeLabel(webinarTime);
  return plans.find((p) => {
    const have = parseTimeLabel(String((p.settings as { webinarTime?: string }).webinarTime ?? ''));
    return (p.settings as { webinarTime?: string }).webinarTime === webinarTime || (want !== null && have !== null && Math.abs(have - want) <= SAME_WEBINAR_MINUTES);
  }) ?? null;
}

export async function loadAutoPlan(app: FastifyInstance): Promise<AutoPlanState> {
  const [row] = await app.db.select().from(integrationSettings).where(eq(integrationSettings.key, PLANNER_AUTO_KEY)).limit(1);
  const stored = (row?.config ?? {}) as { settings?: unknown; lastRun?: AutoPlanRun | null };
  return { settings: autoPlanSettings.parse(stored.settings ?? {}), time: AUTO_PLAN_TIME, lastRun: stored.lastRun ?? null };
}

async function store(app: FastifyInstance, config: { settings: AutoPlanSettings; lastRun: AutoPlanRun | null }) {
  await app.db.insert(integrationSettings).values({ key: PLANNER_AUTO_KEY, config })
    .onConflictDoUpdate({ target: integrationSettings.key, set: { config, updatedAt: new Date() } });
}

export async function saveAutoPlan(app: FastifyInstance, settings: AutoPlanSettings, req: FastifyRequest): Promise<AutoPlanState> {
  const cur = await loadAutoPlan(app);
  await store(app, { settings, lastRun: cur.lastRun });
  await audit(app.db, req, { action: 'planner.auto.save', entityType: 'planner_auto', entityId: PLANNER_AUTO_KEY, changes: { before: cur.settings, after: settings } });
  return loadAutoPlan(app);
}

/** Automatic plans nobody used are removed once their day has passed, so the list stays short (the owner, 12 Oct 2026). Hand-made plans are left alone. */
async function removeStale(app: FastifyInstance, today: string): Promise<number> {
  const gone = await app.db.update(plannerPlans).set({ deletedAt: new Date() })
    .where(and(isNull(plannerPlans.deletedAt), isNull(plannerPlans.createdBy), isNull(plannerPlans.runId), ne(plannerPlans.status, 'used'), lt(plannerPlans.targetDate, today)))
    .returning({ id: plannerPlans.id, sheetTab: plannerPlans.sheetTab });
  if (gone.length) await audit(app.db, null, { action: 'planner.plan.auto_remove', entityType: 'planner_auto', entityId: PLANNER_AUTO_KEY, changes: { before: { plans: gone.map((g) => g.sheetTab) } } });
  return gone.length;
}

/**
 * the owner (8 Oct 2026): today's plan is ready before he arrives. Builds the plan for `today`'s webinar unless one
 * already exists (made by hand or by an earlier run); the result is kept so the page can show it.
 */
export async function autoPlan(app: FastifyInstance, now = new Date()): Promise<AutoPlanRun> {
  const { settings } = await loadAutoPlan(app);
  const today = istToday(now);
  let base: AutoPlanRun = { at: now.toISOString(), sheetTab: `${ddmmyyyy(today)} - ${settings.webinarTime}`, planId: null, skipped: null, error: null };
  let result = base;
  try {
    if (!settings.enabled) result = { ...base, skipped: 'Automatic plans are switched off' };
    else {
      const { targetDate, webinarTime, start, note } = await upcomingWebinar(app, now, settings.webinarTime);
      const sheetTab = `${ddmmyyyy(targetDate)} - ${webinarTime}`;
      base = { ...base, sheetTab, note, removed: await removeStale(app, today) };
      const hoursAway = (start.getTime() - now.getTime()) / 3_600_000;
      const existing = await existingPlanFor(app, targetDate, webinarTime);
      if (existing) result = { ...base, planId: existing.id, skipped: existing.sheetTab === sheetTab ? `A plan for ${sheetTab} already exists` : `A plan for ${ddmmyyyy(targetDate)} already exists (${existing.sheetTab})` };
      else if (hoursAway > WITHIN_HOURS) result = { ...base, skipped: `The next webinar, ${sheetTab}, is ${Math.round(hoursAway)} hours away; its plan is built within ${WITHIN_HOURS} hours of it` };
      else if (hoursAway < -1) result = { ...base, skipped: `${sheetTab} has already started` };
      else {
        const { enabled: _enabled, webinarTime: _fallback, ...plan } = settings;
        result = { ...base, planId: (await plannerService(app).create({ ...plan, webinarTime, targetDate }, null)).id };
      }
    }
  } catch (err) { result = { ...base, error: (err as Error).message.slice(0, 300) }; }
  await store(app, { settings, lastRun: result });
  return result;
}
