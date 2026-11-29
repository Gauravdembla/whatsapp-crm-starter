import { format, formatDistanceToNowStrict, isValid, parseISO } from "date-fns";
import { TZDate } from "@date-fns/tz";

export const APP_TIMEZONE = "Asia/Kolkata";

type DateInput = Date | string | number | null | undefined;

function toDate(v: DateInput): Date | null {
  if (v === null || v === undefined || v === "") return null;
  const d = typeof v === "string" ? parseISO(v) : new Date(v);
  return isValid(d) ? d : null;
}

function inIst(d: Date) {
  return new TZDate(d, APP_TIMEZONE);
}

/** `21 Sep 2026, 7:45 pm` in IST. */
export function formatDateTime(v: DateInput, fallback = "—"): string {
  const d = toDate(v);
  return d ? format(inIst(d), "d MMM yyyy, h:mm a") : fallback;
}

/** `21 Sep 2026` in IST. */
export function formatDate(v: DateInput, fallback = "—"): string {
  const d = toDate(v);
  return d ? format(inIst(d), "d MMM yyyy") : fallback;
}

/** `7:45 pm` in IST. */
export function formatTime(v: DateInput, fallback = "—"): string {
  const d = toDate(v);
  return d ? format(inIst(d), "h:mm a") : fallback;
}

/** `3 minutes ago` / `in 2 hours`. */
export function formatRelative(v: DateInput, fallback = "—"): string {
  const d = toDate(v);
  return d ? formatDistanceToNowStrict(d, { addSuffix: true }) : fallback;
}

/**
 * `3 minutes ago` rounded *down*, so it agrees with a whole-units counter shown beside it:
 * 38 hours reads as "1 day ago", not "2 days ago".
 */
export function formatRelativeFloor(v: DateInput, fallback = "—"): string {
  const d = toDate(v);
  return d ? formatDistanceToNowStrict(d, { addSuffix: true, roundingMethod: "floor" }) : fallback;
}

/** Whole-seconds duration between two instants, e.g. `1m 12s`. */
export function formatDuration(from: DateInput, to: DateInput = new Date()): string {
  const a = toDate(from);
  const b = toDate(to);
  if (!a || !b) return "—";
  const secs = Math.max(0, Math.round((b.getTime() - a.getTime()) / 1000));
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  if (h) return `${h}h ${m}m`;
  if (m) return `${m}m ${s}s`;
  return `${s}s`;
}
