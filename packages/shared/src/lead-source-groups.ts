/**
 * Data-set choices that are not one lead-source value (the owner, 4 Oct 2026). Stored in audiences as these
 * tokens and shown by label; no contact's lead source is changed.
 */
export const NO_LEAD_SOURCE = '@gd-personal-lead';
/** Everyone whose lead source is WABA-<number>: they messaged one of our WhatsApp numbers first. */
export const WHATSAPP_ENQUIRIES = '@whatsapp-enquiries';
export const WHATSAPP_ENQUIRY_PREFIX = 'WABA-';

export const LEAD_SOURCE_GROUPS: readonly { value: string; label: string }[] = [
  { value: NO_LEAD_SOURCE, label: 'GD Personal Lead' },
  { value: WHATSAPP_ENQUIRIES, label: 'WhatsApp enquiries (people who messaged us first)' },
];

/** People of an earlier run who were never sent and were released (7 Oct 2026): `@run:<run id>`. */
export const RELEASED_RUN_PREFIX = '@run:';
/**
 * The warmest people (the owner, 24 Oct 2026): pressed Yes on a webinar invitation in the last `yes` days, or attended a
 * webinar in the last `attended` days. `@warm:<yes>:<attended>`; 0 turns a half off.
 */
export const WARM_PREFIX = '@warm:';
export const warmToken = (yesDays: number, attendedDays: number): string => `${WARM_PREFIX}${Math.trunc(yesDays)}:${Math.trunc(attendedDays)}`;
export function parseWarmToken(v: string): { yesDays: number; attendedDays: number } | null {
  const m = /^@warm:(\d{1,3}):(\d{1,4})$/.exec(v);
  if (!m) return null;
  const yesDays = Number(m[1]), attendedDays = Number(m[2]);
  return yesDays || attendedDays ? { yesDays, attendedDays } : null;
}
const warmLabel = (v: string): string | null => {
  const w = parseWarmToken(v);
  if (!w) return null;
  const parts = [w.yesDays ? `pressed Yes in the last ${w.yesDays} days` : null, w.attendedDays ? `attended a webinar in the last ${w.attendedDays} days` : null].filter(Boolean);
  return `Warm: ${parts.join(' or ')}`;
};
export const isLeadSourceGroup = (v: string): boolean => v === NO_LEAD_SOURCE || v === WHATSAPP_ENQUIRIES || v.startsWith(RELEASED_RUN_PREFIX) || v.startsWith(WARM_PREFIX);
export const leadSourceLabel = (v: string): string => LEAD_SOURCE_GROUPS.find((g) => g.value === v)?.label ?? (v.startsWith(RELEASED_RUN_PREFIX) ? 'Not sent in an earlier run' : warmLabel(v) ?? v);
