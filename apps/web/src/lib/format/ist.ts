import { TZDate } from "@date-fns/tz";
import { format, isValid, parseISO } from "date-fns";
import { APP_TIMEZONE } from "./date";

/** ISO instant → `yyyy-MM-ddTHH:mm` wall-clock string in IST, for `<input type="datetime-local">`. */
export function toIstLocalInput(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = parseISO(iso);
  return isValid(d) ? format(new TZDate(d, APP_TIMEZONE), "yyyy-MM-dd'T'HH:mm") : "";
}

/** `yyyy-MM-ddTHH:mm` typed as IST wall-clock → ISO instant (UTC). Empty input → null. */
export function fromIstLocalInput(value: string): string | null {
  if (!value) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value);
  if (!m) return null;
  const [, y, mo, d, h, mi] = m;
  const zoned = new TZDate(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), 0, APP_TIMEZONE);
  return isValid(zoned) ? new Date(zoned.getTime()).toISOString() : null;
}

/** ISO instant → `yyyy-MM-dd` in IST for `<input type="date">`. */
export function toIstDateInput(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = parseISO(iso);
  return isValid(d) ? format(new TZDate(d, APP_TIMEZONE), "yyyy-MM-dd") : "";
}

/** `yyyy-MM-dd` → ISO instant at start (or end) of that IST day. */
export function fromIstDateInput(value: string, endOfDay = false): string | null {
  if (!value) return null;
  return fromIstLocalInput(`${value}T${endOfDay ? "23:59" : "00:00"}`);
}

/** Human countdown: `2d 4h`, `35m`, `now`, or `overdue`. */
export function formatCountdown(to: string | null | undefined, from: Date = new Date()): string {
  if (!to) return "—";
  const d = parseISO(to);
  if (!isValid(d)) return "—";
  const secs = Math.round((d.getTime() - from.getTime()) / 1000);
  if (secs <= 0) return secs > -60 ? "now" : "overdue";
  const days = Math.floor(secs / 86_400);
  const hours = Math.floor((secs % 86_400) / 3600);
  const mins = Math.floor((secs % 3600) / 60);
  if (days) return `${days}d ${hours}h`;
  if (hours) return `${hours}h ${mins}m`;
  if (mins) return `${mins}m`;
  return `${secs}s`;
}
