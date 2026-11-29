import { sql, type SQL } from 'drizzle-orm';
import { contacts } from '@aoe/db';
import { toE164 } from '@aoe/normaliser';

const likeEscape = (s: string) => s.replace(/[\\%_]/g, (m) => `\\${m}`);

/**
 * Search-as-you-type predicate. Every branch is index-backed:
 *  - digits      → phone_national prefix (btree text_pattern_ops) OR exact E.164 (unique index)
 *  - contains @  → email prefix (btree text_pattern_ops) OR trigram on search_text
 *  - < 3 chars   → lower(name) prefix (btree text_pattern_ops)
 *  - otherwise   → trigram ILIKE on search_text (GIN)
 */
export function searchPredicate(raw: string): SQL | undefined {
  const q = raw.trim();
  if (!q) return undefined;
  if (/^\+?\d[\d\s-]*$/.test(q)) {
    const digits = q.replace(/\D/g, '');
    const national = digits.replace(/^91(?=\d{10}$)/, '');
    const e164 = toE164(q);
    const prefix = sql`${contacts.phoneNational} like ${likeEscape(national) + '%'}`;
    return e164 ? sql`(${prefix} or ${contacts.phoneE164} = ${e164})` : prefix;
  }
  if (q.includes('@')) {
    const lower = q.toLowerCase();
    const prefix = sql`${contacts.email} like ${likeEscape(lower) + '%'}`;
    return lower.length >= 3 ? sql`(${prefix} or ${contacts.searchText} ilike ${'%' + likeEscape(lower) + '%'})` : prefix;
  }
  if (q.length < 3) return sql`lower(${contacts.name}) like ${likeEscape(q.toLowerCase()) + '%'}`;
  return sql`${contacts.searchText} ilike ${'%' + likeEscape(q) + '%'}`;
}
