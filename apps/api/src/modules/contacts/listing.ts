import { and, asc, desc, isNull, sql, type SQL } from 'drizzle-orm';
import { contacts, contactTags, tags, type Db } from '@aoe/db';
import type { ContactLifecycle } from '@aoe/shared';
import { badRequest } from '../../lib/errors.js';
import { decodeCursor, encodeCursor } from '../../lib/cursor.js';
import { pgArray } from '../../lib/sql.js';
import type { FieldResolver } from '../custom-fields/registry.js';
import { compileFilter } from './filter-compiler.js';
import { countContacts, type CountResult } from './counts.js';
import { tagsFor, toContactDto, type ContactRow } from './dto.js';
import { searchPredicate } from './search.js';
import type { ContactDto, ContactSort, CountMode, FilterNode, ListContactsQuery } from './schemas.js';

export const alive = () => isNull(contacts.deletedAt);

interface SortSpec { expr: SQL; dir: 'asc' | 'desc'; cast: string; value: (r: ContactRow) => string }
const SORT: Record<ContactSort, SortSpec> = {
  '-created_at': { expr: sql`${contacts.createdAt}`, dir: 'desc', cast: 'timestamptz', value: r => r.createdAt.toISOString() },
  'created_at': { expr: sql`${contacts.createdAt}`, dir: 'asc', cast: 'timestamptz', value: r => r.createdAt.toISOString() },
  'name': { expr: sql`coalesce(lower(${contacts.name}), '')`, dir: 'asc', cast: 'text', value: r => r.name?.toLowerCase() ?? '' },
  '-name': { expr: sql`coalesce(lower(${contacts.name}), '')`, dir: 'desc', cast: 'text', value: r => r.name?.toLowerCase() ?? '' },
  'email': { expr: sql`coalesce(${contacts.email}, '')`, dir: 'asc', cast: 'text', value: r => r.email ?? '' },
  '-email': { expr: sql`coalesce(${contacts.email}, '')`, dir: 'desc', cast: 'text', value: r => r.email ?? '' },
};

interface Cursor extends Record<string, unknown> { s: ContactSort; v: string; i: string }

export interface PageSpec {
  where: SQL | undefined; sort: ContactSort; cursor?: string | undefined; limit: number;
  count: CountMode; fields?: string[] | undefined; isUnfiltered?: boolean; unfilteredLifecycle?: ContactLifecycle | undefined;
}

/** The keyset page query: `(sortKey, id)` row-value comparison + matching ORDER BY, so `contacts_list_ix` serves the default sort. */
export function pageQuery(db: Db, spec: PageSpec) {
  const s = SORT[spec.sort];
  const c = decodeCursor<Cursor>(spec.cursor);
  if (c && c.s !== spec.sort) throw badRequest('Cursor does not match the requested sort');
  const cmp = s.dir === 'desc' ? sql`<` : sql`>`;
  const after = c ? sql`(${s.expr}, ${contacts.id}) ${cmp} (${c.v}::${sql.raw(s.cast)}, ${c.i}::uuid)` : undefined;
  const order = s.dir === 'desc' ? [desc(s.expr), desc(contacts.id)] : [asc(s.expr), asc(contacts.id)];
  return db.select().from(contacts).where(and(alive(), spec.where, after)).orderBy(...order).limit(spec.limit + 1);
}

export interface PageResult { data: ContactDto[]; pageInfo: CountResult & { nextCursor: string | null; hasMore: boolean } }

export async function runPage(db: Db, resolver: FieldResolver, spec: PageSpec, opts: { maskSensitive: boolean }): Promise<PageResult> {
  const s = SORT[spec.sort];
  const [rows, counted] = await Promise.all([
    pageQuery(db, spec),
    countContacts(db, { mode: spec.count, where: and(alive(), spec.where)!, isUnfiltered: spec.isUnfiltered, unfilteredLifecycle: spec.unfilteredLifecycle }),
  ]);
  const hasMore = rows.length > spec.limit;
  const page = rows.slice(0, spec.limit);
  const tagMap = await tagsFor(db, page.map(r => r.id));
  const cfKeys = spec.fields?.some(f => f.startsWith('cf.')) ? new Set(spec.fields.filter(f => f.startsWith('cf.')).map(f => f.slice(3))) : undefined;
  const data = page.map(r => toContactDto(r, tagMap.get(r.id) ?? [], resolver, { maskSensitive: opts.maskSensitive, customFieldKeys: cfKeys }));
  const last = page.at(-1);
  return { data, pageInfo: { ...counted, hasMore, nextCursor: hasMore && last ? encodeCursor({ s: spec.sort, v: s.value(last), i: last.id }) : null } };
}

/** WHERE for the simple list endpoint (`lifecycle`, `q`, `tag`). */
export function listPredicate(q: Pick<ListContactsQuery, 'lifecycle' | 'q' | 'tag'>): { where: SQL | undefined; isUnfiltered: boolean } {
  const parts: (SQL | undefined)[] = [];
  if (q.lifecycle) parts.push(sql`${contacts.lifecycle} = ${q.lifecycle}`);
  if (q.q) parts.push(searchPredicate(q.q));
  if (q.tag) {
    const key = q.tag.trim().toLowerCase();
    parts.push(sql`exists (select 1 from ${contactTags} ct join ${tags} t on t.id = ct.tag_id where ct.contact_id = ${contacts.id} and (t.name_normalized = ${key} or t.id::text = ${q.tag}))`);
  }
  const defined = parts.filter((p): p is SQL => !!p);
  return { where: defined.length ? and(...defined) : undefined, isUnfiltered: !q.q && !q.tag };
}

// ---------- shared with bulk-ops / imports ----------
export type BulkTarget = { ids: string[] } | { where: FilterNode };

/** Predicate over live contacts for a bulk target. Reusable in UPDATE/DELETE/SELECT statements against the `contacts` table. */
export function resolveTarget(target: BulkTarget, resolver: FieldResolver): SQL {
  if ('ids' in target) {
    if (!target.ids.length) throw badRequest('Target ids must not be empty');
    return and(alive(), sql`${contacts.id} = any(${pgArray(target.ids, 'uuid')})`)!;
  }
  return and(alive(), compileFilter(target.where, resolver).where)!;
}

/** Streams matching contact ids in ascending-id chunks (keyset on the primary key), for chunked bulk jobs. */
export async function* iterateTargetIds(db: Db, predicate: SQL, chunk = 5_000): AsyncGenerator<string[]> {
  let last: string | null = null;
  for (;;) {
    const rows = await db.select({ id: contacts.id }).from(contacts)
      .where(and(predicate, last ? sql`${contacts.id} > ${last}::uuid` : undefined)).orderBy(asc(contacts.id)).limit(chunk);
    if (!rows.length) return;
    yield rows.map(r => r.id);
    last = rows[rows.length - 1]!.id;
    if (rows.length < chunk) return;
  }
}
