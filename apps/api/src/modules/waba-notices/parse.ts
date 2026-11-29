import { wabaNumber } from '../sheet-sync/senders.js';

export type NoticeKind = 'spam' | 'review_confirmed';
export interface ParsedNotice { kind: NoticeKind; accountName: string; number: string | null; metaWabaId: string | null; excerpt: string }

/** "WhatsApp Business account 917370395591-BM14-Wa... – 27001015967739744 has been identified as sending spam." */
/** The name is short and never contains the phrase itself: a subject line "Your WhatsApp Business account is violating policy" ahead of a notice must not swallow it. */
const SPAM = /WhatsApp Business account\s+((?:(?!WhatsApp Business account).){1,80}?)\s+[–—-]\s+(\d{10,20})\s+has been identified as sending spam/g;
/** "The review you requested for 917370395591-BM14-Wa... has confirmed that the account's activity violates …" */
const REVIEW = /review you requested for\s+((?:(?!review you requested).){1,80}?)\s+has confirmed that the account(?:'|’)s activity violates/g;

/** The phone number Meta writes into the account's name ("917370395591-BM14-Wa...", "WABA - 7572773365"); null when the name has none. */
export function numberInName(name: string): string | null {
  const m = /(\d{10,15})/.exec(name);
  return m ? wabaNumber(m[1]!) : null;
}

/** Every notice in a piece of email text: a forward of several notices yields several. Repeats of the same account and kind count once. */
export function parseMetaNotices(text: string): ParsedNotice[] {
  const clean = text.replace(/\s+/g, ' ');
  const out: ParsedNotice[] = [];
  const seen = new Set<string>();
  const push = (n: ParsedNotice) => { const k = `${n.kind}|${n.accountName}|${n.metaWabaId ?? ''}`; if (!seen.has(k)) { seen.add(k); out.push(n); } };
  for (const m of clean.matchAll(SPAM)) push({ kind: 'spam', accountName: m[1]!.trim(), number: numberInName(m[1]!), metaWabaId: m[2]!, excerpt: m[0].slice(0, 300) });
  for (const m of clean.matchAll(REVIEW)) push({ kind: 'review_confirmed', accountName: m[1]!.trim(), number: numberInName(m[1]!), metaWabaId: null, excerpt: m[0].slice(0, 300) });
  return out;
}
