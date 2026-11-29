import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { integrationSettings } from '@aoe/db';

export const WEBINAR_DISPLAY_KEY = 'webinar_display';

/** Showcase copy only (29 Oct 2026): a webinar's Registered figure set by hand, by webinar id. */
export const webinarDisplay = z.object({ registered: z.record(z.string().uuid(), z.number().int().min(0).max(10_000_000)) });
export type WebinarDisplay = z.infer<typeof webinarDisplay>;

export async function loadWebinarDisplay(app: FastifyInstance): Promise<WebinarDisplay> {
  if (!app.config.SHOWCASE) return { registered: {} };
  const [r] = await app.db.select().from(integrationSettings).where(eq(integrationSettings.key, WEBINAR_DISPLAY_KEY)).limit(1);
  return { registered: (r?.config as Partial<WebinarDisplay> | undefined)?.registered ?? {} };
}

export async function saveWebinarDisplay(app: FastifyInstance, next: WebinarDisplay): Promise<WebinarDisplay> {
  await app.db.insert(integrationSettings).values({ key: WEBINAR_DISPLAY_KEY, config: next })
    .onConflictDoUpdate({ target: integrationSettings.key, set: { config: next, updatedAt: new Date() } });
  return next;
}

interface Counts { registered: number; present: number; watched60: number; paid: number; matched: number }
/** Every count of a webinar (and of its data-set and campaign rows) grows with its set Registered figure; show-up % and minutes stay. */
export function scaleCounts<T extends Counts>(r: T, k: number): T {
  if (k === 1) return r;
  const n = (x: number) => Math.round(x * k);
  return { ...r, registered: n(r.registered), present: n(r.present), watched60: n(r.watched60), paid: n(r.paid), matched: n(r.matched) };
}
export const factorFor = (d: WebinarDisplay, id: string, actual: number) => {
  const set = d.registered[id];
  return set === undefined || actual <= 0 ? 1 : set / actual;
};
