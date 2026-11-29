/** Date/label/tag formatting for webinars. All output is in the webinar's zone (default Asia/Kolkata). */
export const DEFAULT_TZ = 'Asia/Kolkata';

export const TAG_PREFIX_FORMATS = ['', 'ddmmyy', 'ddmmmyyyy', 'ddmmmmyyyy', 'ddmmyy-hh:mm', 'ddmmmyyyy-hh:mm', 'ddmmmmyyyy-hh:mm'] as const;
export type TagPrefixFormat = (typeof TAG_PREFIX_FORMATS)[number];

interface Parts { day: number; month: number; year: number; hour24: number; minute: number; second: number; weekday: string; monthLong: string; monthShort: string; hour12: number; period: 'AM' | 'PM' }

const cache = new Map<string, Intl.DateTimeFormat>();
function formatter(tz: string): Intl.DateTimeFormat {
  let f = cache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
    cache.set(tz, f);
  }
  return f;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function zonedParts(d: Date, tz = DEFAULT_TZ): Parts {
  const p: Record<string, string> = {};
  for (const x of formatter(tz).formatToParts(d)) p[x.type] = x.value;
  const monthLong = p['month'] ?? 'January';
  const hour24 = Number(p['hour']) % 24;
  return {
    day: Number(p['day']), month: MONTHS.indexOf(monthLong) + 1, year: Number(p['year']), hour24, minute: Number(p['minute']), second: Number(p['second']),
    weekday: p['weekday'] ?? '', monthLong, monthShort: monthLong.slice(0, 3),
    hour12: hour24 % 12 === 0 ? 12 : hour24 % 12, period: hour24 < 12 ? 'AM' : 'PM',
  };
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

export function ordinal(n: number): string {
  const v = n % 100;
  if (v >= 11 && v <= 13) return `${n}th`;
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
}

export interface WebinarLabels { dayLabel: string; dateLabel: string; timeLabel: string }

/** 'Thursday' / '25th September 2026' / '07:00 PM'. */
export function webinarLabels(startsAt: Date, tz = DEFAULT_TZ): WebinarLabels {
  const p = zonedParts(startsAt, tz);
  return { dayLabel: p.weekday, dateLabel: `${ordinal(p.day)} ${p.monthLong} ${p.year}`, timeLabel: `${pad(p.hour12)}:${pad(p.minute)} ${p.period}` };
}

/** Legacy `webinardate` shape consumed by n8n/Flowmattic: `MM/DD/YYYY, hh:mm:ss AM`. */
export function legacyWebinarDate(startsAt: Date, tz = DEFAULT_TZ): string {
  const p = zonedParts(startsAt, tz);
  return `${pad(p.month)}/${pad(p.day)}/${p.year}, ${pad(p.hour12)}:${pad(p.minute)}:${pad(p.second)} ${p.period}`;
}

export function formatTagPrefix(format: string, startsAt: Date, tz = DEFAULT_TZ): string {
  if (!format) return '';
  const p = zonedParts(startsAt, tz);
  const [datePart, timePart] = format.toLowerCase().split('-');
  const date = datePart === 'ddmmmmyyyy' ? `${pad(p.day)}${p.monthLong.toUpperCase()}${p.year}`
    : datePart === 'ddmmmyyyy' ? `${pad(p.day)}${p.monthShort.toUpperCase()}${p.year}`
      : `${pad(p.day)}${pad(p.month)}${pad(p.year % 100)}`;
  return timePart === 'hh:mm' ? `${date}-${pad(p.hour24)}:${pad(p.minute)}` : date;
}

export interface TagRuleLike { prefixFormat: string; content: string; suffix: string }

/** `[prefix, content, suffix].filter(Boolean).join('-')`, mirroring the old dashboard. */
export function buildWebinarTag(rule: TagRuleLike, startsAt: Date | null, tz = DEFAULT_TZ): string {
  const prefix = startsAt ? formatTagPrefix(rule.prefixFormat, startsAt, tz) : '';
  return [prefix, rule.content, rule.suffix].filter(Boolean).join('-');
}
