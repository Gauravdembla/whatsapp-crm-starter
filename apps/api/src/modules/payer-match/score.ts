/** One contact that could be the payer on a payment screenshot, with what points to them. */
export interface PayerCandidate {
  id: string; name: string | null; phone: string; email: string | null; lifecycle: string; leadSource: string | null;
  lastBatch: string | null; lastMessagedAt: Date | null; yesPressedAt: Date | null;
  /** How the contact was found: by the payer's last four digits, or by a name in the note or on the account (a family payment). */
  foundBy: 'phone' | 'name';
}
export interface ScoredCandidate extends PayerCandidate { score: number; signals: string[] }

const BANK_WORDS = new Set(['bank', 'baroda', 'hdfc', 'icici', 'axis', 'kotak', 'state', 'india', 'union', 'canara', 'punjab', 'national', 'yes', 'idfc', 'first', 'federal', 'indusind', 'standard', 'chartered', 'paytm', 'payments', 'airtel', 'ltd', 'limited', 'the', 'and', 'cooperative', 'co', 'op', 'sbi', 'pnb', 'boi', 'ubi', 'rbl', 'au', 'small', 'finance']);
/** Name words in a payment note or the "From:" line, without the bank in brackets and without bank words. */
export const nameWords = (s: string | null | undefined): string[] => tokens((s ?? '').replace(/\(.*?\)/g, ' ')).filter((t) => t.length >= 3 && !BANK_WORDS.has(t));

/** What people type in a note about the programme, not a name (a note like "Master class" must not match people named Master). */
const PROGRAMME_WORDS = new Set(['angel', 'angels', 'earth', 'aoe', 'master', 'masterclass', 'class', 'classes', 'course', 'program', 'programme', 'platinum', 'blocking', 'booking',
  'webinar', 'session', 'workshop', 'retreat', 'offline', 'online', 'card', 'deck', 'payment', 'pay', 'paid', 'fee', 'fees', 'amount', 'balance', 'part', 'full', 'remaining',
  'advance', 'registration', 'gpay', 'upi', 'transfer', 'for', 'tag', 'mango', 'thanks', 'thank', 'you']);
/** Name words in a payment note, without programme words. */
export const noteNameWords = (s: string | null | undefined): string[] => nameWords(s).filter((t) => !PROGRAMME_WORDS.has(t));

/** The account holder's given name and surname: the middle word is usually the father's name and matches strangers ("ASHA VINOD KUMAR"). */
export const accountHolderWords = (bankName: string | null | undefined): string[] => {
  const w = nameWords(bankName);
  return [...new Set(w.length > 2 ? [w[0]!, w[w.length - 1]!] : w)];
};

/**
 * The receipt's surname: the last word of the account holder's name, else of the payer name; none from a single word
 * ("MEERA M SHAH (ICICI)" gives "shah").
 */
export const payerSurname = (bankName: string | null | undefined, name: string | null | undefined): string | null => {
  const from = (w: string[]) => (w.length >= 2 ? w[w.length - 1]! : null);
  return from(accountHolderWords(bankName)) ?? from(nameWords(name));
};

/** The signals that say the receipt's name is this person's. */
const NAME_SIGNALS = ['name shares', 'named in the payment note', 'surname'] as const;
const isNameSignal = (s: string) => NAME_SIGNALS.some((p) => s.startsWith(p));
/** Points for the payer's number with the receipt's surname: more than a first name (2) and being a customer (2) together. */
const SURNAME_ON_PHONE = 5;

const tokens = (s: string | null | undefined): string[] =>
  (s ?? '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter((t) => t.length >= 2 && !['ms', 'mr', 'mrs', 'dr', 'smt', 'shri'].includes(t));

/**
 * How CRM Build matched screenshots by hand (19–25 Oct 2026), as points: the name on the screenshot shares words with
 * the contact's name, the email or UPI handle echoes the name, and the person was messaged or pressed Yes just before paying.
 */
export function scorePayer(c: PayerCandidate, input: { names: string[]; surname?: string | null; note?: string | null; upiHandle?: string | null; paidAt: Date }): ScoredCandidate {
  const signals: string[] = [];
  let score = 0;
  // Someone paying for a family member types the customer's name in the note (a husband pays for his wife, note "asha s").
  const noteWords = noteNameWords(input.note);
  // A whole word of the name: "asha" must not pick Ashank or ashankverma@….
  const nameHas = tokens(c.name);
  const inNote = noteWords.filter((t) => nameHas.includes(t));
  if (inNote.length) { score += 3; signals.push(`named in the payment note ("${inNote.join(' ')}")`); }
  if (c.foundBy === 'name' && c.lifecycle === 'customer') { score += 2; signals.push('an existing customer (a repeat payer)'); }
  const want = new Set(input.names.flatMap(tokens));
  const have = tokens(c.name);
  const shared = have.filter((t) => want.has(t));
  if (shared.length) { score += 2 * Math.min(shared.length, 2); signals.push(`name shares "${shared.join(' ')}"`); }
  const local = (c.email ?? '').split('@')[0]!.toLowerCase().replace(/[^a-z]/g, '');
  // Whole words of the email only, or two of the payer's words run together ("meerashah"): "asha" is not in "ashankverma".
  const parts = (c.email ?? '').split('@')[0]!.toLowerCase().split(/[^a-z]+/).filter(Boolean);
  const long = [...want].filter((t) => t.length >= 3);
  // Initials run into the name count too: "Meera CC" is ccmeera5@….
  const echo = long.filter((t) => parts.some((p) => p === t || [...want].some((u) => u !== t && (p === t + u || p === u + t))));
  if (echo.length) { score += 2; signals.push(`email ${c.email} has "${echo.join(' ')}"`); }
  // The payer's own number with the receipt's surname in the name or email (Meera, shah.meera@…, paid as "MEERA M SHAH").
  const sur = input.surname?.toLowerCase();
  if (c.foundBy === 'phone' && sur && (have.includes(sur) || parts.includes(sur) || (sur.length >= 4 && local.includes(sur)))) {
    score += SURNAME_ON_PHONE; signals.push(`surname "${sur}" on the payer's number`);
  }
  // GPay shows only the handle's tail ("••••cc-1@okicici"): drop the dots, a trailing "-1", and compare what is left with the email.
  // A short tail is in thousands of emails, so it needs 5 letters and is worth 1 point.
  const handle = (input.upiHandle ?? '').toLowerCase().split('@')[0]!.replace(/[•*.]+/g, '').replace(/[-_]?\d+$/, '').replace(/[^a-z0-9]/g, '');
  if (handle.length >= 5 && local.includes(handle)) { score += 1; signals.push(`UPI handle "${input.upiHandle}" matches the email`); }
  const day = 86_400_000;
  if (c.yesPressedAt && input.paidAt.getTime() - c.yesPressedAt.getTime() < 2 * day && c.yesPressedAt <= input.paidAt) { score += 3; signals.push('pressed Yes in the 2 days before paying'); }
  if (c.lastMessagedAt && input.paidAt.getTime() - c.lastMessagedAt.getTime() < 2 * day && c.lastMessagedAt <= input.paidAt) { score += 2; signals.push(`in a run 2 days or less before paying (${c.lastBatch ?? 'batch'})`); }
  if (c.lifecycle === 'customer') signals.push('already a customer');
  return { ...c, score, signals };
}

/**
 * Safe to submit without a person: one clear leader with a name match and a lead of at least 2 points. Never when the
 * leader was found by name while someone on the payer's own number also has the name.
 */
export function verdict(sorted: ScoredCandidate[]): 'confident' | 'ambiguous' | 'none' {
  const [a, b] = sorted;
  if (!a || a.score < 2) return 'none';
  const named = a.signals.some(isNameSignal);
  const phoneRival = a.foundBy === 'name' && sorted.some((c) => c !== a && c.foundBy === 'phone' && c.signals.some((s) => s.startsWith('name shares') || s.startsWith('surname')));
  return named && !phoneRival && a.score >= 4 && (!b || a.score - b.score >= 2) ? 'confident' : 'ambiguous';
}
