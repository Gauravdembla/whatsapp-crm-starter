import { sql, type SQL } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import { contactMessageStats, contacts, contactTags, inboundMessages, payments, tags } from '@aoe/db';
import { toE164 } from '@aoe/normaliser';
import { isUuid } from '../../lib/ids.js';
import { badRequest } from '../../lib/errors.js';
import { pgArray } from '../../lib/sql.js';
import { contactColumn, type FieldDef, type FieldResolver } from '../custom-fields/registry.js';
import type { FilterCondition, FilterNode, FilterOp } from './schemas.js';

export const MAX_DEPTH = 3;
export const MAX_CONDITIONS = 20;

/** Lower is cheaper; `and` groups are emitted cheapest-first so Postgres short-circuits on selective, indexed predicates. */
export const COST = { key: 0, flag: 1, promoted: 2, tags: 3, related: 3, jsonbIndexed: 4, jsonb: 5, scan: 6 } as const;

/**
 * Engagement lives in `contact_message_stats`, keyed by `contact_id`, so each condition is a
 * primary-key lookup per candidate row. `and` groups are emitted cheapest-first, so pairing one of
 * these with a selective indexed predicate such as `wa_batch_label` keeps the lookup off the full table.
 */
const statExpr = (col: PgColumn, zeroWhenMissing: boolean): SQL => {
  const sub = sql`(select ${col} from ${contactMessageStats} where ${contactMessageStats.contactId} = ${contacts.id})`;
  return zeroWhenMissing ? sql`coalesce(${sub}, 0)` : sub;
};
const statCount = (col: PgColumn): Target => ({ expr: statExpr(col, true), kind: 'number', cost: COST.related });
const statAt = (col: PgColumn): Target => ({ expr: statExpr(col, false), kind: 'datetime', cost: COST.related });

export interface Compiled { where: SQL; cost: number; conditions: number }

type ValueKind = 'text' | 'number' | 'date' | 'datetime' | 'boolean' | 'uuid' | 'enum';
interface Target { expr: SQL; kind: ValueKind; cost: number; caseInsensitive?: boolean; jsonbKey?: string; scanCost?: number }

const NULL_OPS = new Set<FilterOp>(['is_empty', 'is_not_empty', 'exists', 'not_exists']);
const LIST_OPS = new Set<FilterOp>(['in', 'not_in', 'has_any', 'has_all', 'has_none']);
const TEXT_OPS = new Set<FilterOp>(['contains', 'not_contains', 'starts_with', 'ends_with']);
const RANGE_OPS = new Set<FilterOp>(['gt', 'gte', 'lt', 'lte', 'between']);

const fail = (c: FilterCondition, why: string) => badRequest(`Filter "${c.field} ${c.op}": ${why}`, { field: c.field, op: c.op });
const likeEscape = (s: string) => s.replace(/[\\%_]/g, (m) => `\\${m}`);

export function compileFilter(node: FilterNode, resolver: FieldResolver): Compiled {
  const ctx = { conditions: 0 };
  const out = compileNode(node, resolver, 1, ctx);
  return { where: out.where, cost: out.cost, conditions: ctx.conditions };
}

function compileNode(node: FilterNode, resolver: FieldResolver, depth: number, ctx: { conditions: number }): { where: SQL; cost: number } {
  if ('and' in node || 'or' in node) {
    if (depth > MAX_DEPTH) throw badRequest(`Filter nesting deeper than ${MAX_DEPTH} levels`);
    const isAnd = 'and' in node;
    const children = (isAnd ? node.and : node.or).map(n => compileNode(n, resolver, depth + 1, ctx)).sort((a, b) => a.cost - b.cost);
    const cost = isAnd ? children[0]!.cost : children[children.length - 1]!.cost;
    return { where: sql`(${sql.join(children.map(c => c.where), isAnd ? sql` and ` : sql` or `)})`, cost };
  }
  if (++ctx.conditions > MAX_CONDITIONS) throw badRequest(`Filter has more than ${MAX_CONDITIONS} conditions`);
  return compileCondition(node, resolver);
}

function compileCondition(c: FilterCondition, resolver: FieldResolver): { where: SQL; cost: number } {
  if (c.field === 'tags') return compileTags(c);
  if (c.field === 'suppressed') return { where: boolFlag(c, sql`${contacts.suppressedAt} is not null`), cost: COST.flag };
  if (c.field === 'wa_exported') return { where: boolFlag(c, sql`${contacts.lastWaExportAt} is not null`), cost: COST.flag };
  if (c.field === 'replied') return { where: boolFlag(c, sql`${statExpr(contactMessageStats.lastInboundAt, false)} is not null`), cost: COST.related };
  if (c.field === 'reply_text') return compileReplyText(c);
  if (c.field === 'payment_product') return compilePaymentText(c, payments.product, 'payment_product');
  if (c.field === 'payment_provider') return compilePaymentText(c, payments.provider, 'payment_provider');
  if (c.field === 'phone') return compilePhone(c);
  const t = resolveTarget(c, resolver);
  return { where: compileOp(c, t), cost: TEXT_OPS.has(c.op) ? (t.scanCost ?? COST.scan) : t.cost };
}

function resolveTarget(c: FilterCondition, resolver: FieldResolver): Target {
  switch (c.field) {
    case 'id': return { expr: sql`${contacts.id}`, kind: 'uuid', cost: COST.key };
    case 'name': return { expr: sql`${contacts.name}`, kind: 'text', cost: COST.promoted, caseInsensitive: true };
    case 'email': return { expr: sql`${contacts.email}`, kind: 'text', cost: COST.promoted, caseInsensitive: true };
    case 'lifecycle': return { expr: sql`${contacts.lifecycle}`, kind: 'enum', cost: COST.flag };
    case 'wa_batch_label': return { expr: sql`${contacts.waBatchLabel}`, kind: 'text', cost: COST.promoted };
    case 'last_wa_export_at': return { expr: sql`${contacts.lastWaExportAt}`, kind: 'datetime', cost: COST.flag };
    case 'created_at': return { expr: sql`${contacts.createdAt}`, kind: 'datetime', cost: COST.flag };
    case 'updated_at': return { expr: sql`${contacts.updatedAt}`, kind: 'datetime', cost: COST.flag };
    case 'wa_sent': return statCount(contactMessageStats.sent);
    case 'wa_delivered': return statCount(contactMessageStats.delivered);
    case 'wa_read': return statCount(contactMessageStats.read);
    case 'wa_failed': return statCount(contactMessageStats.failed);
    case 'last_delivered_at': return statAt(contactMessageStats.lastDeliveredAt);
    case 'last_read_at': return statAt(contactMessageStats.lastReadAt);
    case 'last_failed_at': return statAt(contactMessageStats.lastFailedAt);
    case 'last_replied_at': return statAt(contactMessageStats.lastInboundAt);
    case 'payment_total': return paymentAgg(sql`coalesce(sum(${payments.amount}), 0)`, 'number', true);
    case 'payment_count': return paymentAgg(sql`count(*)`, 'number', true);
    case 'last_payment_at': return paymentAgg(sql`max(${payments.paidAt})`, 'datetime', false);
  }
  if (!c.field.startsWith('cf.')) throw fail(c, 'unknown field');
  const def = resolver.resolve(c.field.slice(3));
  if (!def) throw fail(c, 'unknown custom field');
  return customFieldTarget(def, c);
}

function customFieldTarget(def: FieldDef, c: FilterCondition): Target {
  if (def.storage === 'column') {
    const col = def.columnName ? contactColumn(def.columnName) : undefined;
    if (!col) throw fail(c, 'field column is not mapped');
    return { expr: sql`${col.column}`, kind: def.type === 'string' ? 'text' : def.type, cost: COST.promoted };
  }
  const raw = sql`(${contacts.attributes}->>${def.key})`;
  const cast: Record<FieldDef['type'], SQL> = {
    string: raw, number: sql`${raw}::numeric`, date: sql`${raw}::date`, datetime: sql`${raw}::timestamptz`, boolean: sql`${raw}::boolean`,
  };
  return { expr: cast[def.type], kind: def.type === 'string' ? 'text' : def.type, cost: COST.jsonb, jsonbKey: def.key, scanCost: COST.scan };
}

function compileOp(c: FilterCondition, t: Target): SQL {
  const { op } = c;
  if (NULL_OPS.has(op)) return nullOp(c, t);
  if (op === 'has_any' || op === 'has_all' || op === 'has_none') throw fail(c, 'tag operators only apply to "tags"');
  if (t.kind === 'boolean') {
    if (op !== 'eq' && op !== 'neq') throw fail(c, 'boolean fields support eq/neq/is_empty/is_not_empty');
    const v = scalar(c, t);
    return op === 'eq' ? sql`${t.expr} = ${v}` : sql`${t.expr} is distinct from ${v}`;
  }
  if (TEXT_OPS.has(op)) return textOp(c, t);
  if (RANGE_OPS.has(op)) return rangeOp(c, t);
  if (op === 'in' || op === 'not_in') {
    const arr = list(c).map(v => coerce(c, t, v));
    const member = sql`${t.expr} = any(${arrayParam(arr, t)})`;
    return op === 'in' ? member : sql`(${t.expr} is null or not ${member})`;
  }
  if (op === 'eq' || op === 'neq') {
    const v = scalar(c, t);
    if (op === 'eq') return t.jsonbKey && t.kind === 'text' ? sql`${contacts.attributes} @> ${JSON.stringify({ [t.jsonbKey]: v })}::jsonb` : eqExpr(t, v);
    return sql`(${t.expr} is null or not ${eqExpr(t, v)})`;
  }
  throw fail(c, 'unsupported operator');
}

const eqExpr = (t: Target, v: unknown): SQL => t.caseInsensitive ? sql`lower(${t.expr}) = ${String(v).toLowerCase()}` : sql`${t.expr} = ${v}`;

function nullOp(c: FilterCondition, t: Target): SQL {
  if (t.jsonbKey) {
    const has = sql`${contacts.attributes} ? ${t.jsonbKey}`;
    const text = sql`coalesce(${contacts.attributes}->>${t.jsonbKey}, '')`;
    return { exists: has, not_exists: sql`not (${has})`, is_empty: sql`${text} = ''`, is_not_empty: sql`${text} <> ''` }[c.op as 'exists'];
  }
  if (t.kind === 'text') {
    return { exists: sql`${t.expr} is not null`, not_exists: sql`${t.expr} is null`, is_empty: sql`coalesce(${t.expr}, '') = ''`, is_not_empty: sql`coalesce(${t.expr}, '') <> ''` }[c.op as 'exists'];
  }
  return c.op === 'exists' || c.op === 'is_not_empty' ? sql`${t.expr} is not null` : sql`${t.expr} is null`;
}

function textOp(c: FilterCondition, t: Target): SQL {
  if (t.kind !== 'text') throw fail(c, 'text operators need a string field');
  const v = likeEscape(scalarString(c));
  const pattern = c.op === 'starts_with' ? `${v}%` : c.op === 'ends_with' ? `%${v}` : `%${v}%`;
  if (c.op === 'starts_with' && t.caseInsensitive) return sql`lower(${t.expr}) like ${pattern.toLowerCase()}`;
  const match = sql`${t.expr} ilike ${pattern}`;
  if (c.op === 'not_contains') return sql`(${t.expr} is null or not ${match})`;
  return t.caseInsensitive && c.op === 'contains' ? sql`(${contacts.searchText} ilike ${pattern} and ${match})` : match;
}

function rangeOp(c: FilterCondition, t: Target): SQL {
  if (t.kind === 'text' || t.kind === 'uuid' || t.kind === 'enum') throw fail(c, 'range operators need a number or date field');
  if (c.op === 'between') {
    const arr = list(c);
    if (arr.length !== 2) throw fail(c, 'between needs [from, to]');
    return sql`${t.expr} between ${coerce(c, t, arr[0])} and ${coerce(c, t, arr[1])}`;
  }
  const v = scalar(c, t);
  return { gt: sql`${t.expr} > ${v}`, gte: sql`${t.expr} >= ${v}`, lt: sql`${t.expr} < ${v}`, lte: sql`${t.expr} <= ${v}` }[c.op as 'gt'];
}

function compilePhone(c: FilterCondition): { where: SQL; cost: number } {
  if (NULL_OPS.has(c.op)) return { where: nullOp(c, { expr: sql`${contacts.phoneE164}`, kind: 'text', cost: COST.promoted }), cost: COST.promoted };
  if (c.op === 'eq' || c.op === 'neq') {
    const e164 = toE164(scalarString(c));
    if (!e164) throw fail(c, 'invalid phone number');
    return { where: c.op === 'eq' ? sql`${contacts.phoneE164} = ${e164}` : sql`${contacts.phoneE164} is distinct from ${e164}`, cost: COST.key };
  }
  if (c.op === 'in' || c.op === 'not_in') {
    const arr = list(c).map(v => toE164(String(v))).filter((v): v is string => !!v);
    const member = sql`${contacts.phoneE164} = any(${pgArray(arr, 'text')})`;
    return { where: c.op === 'in' ? member : sql`(${contacts.phoneE164} is null or not ${member})`, cost: COST.key };
  }
  if (TEXT_OPS.has(c.op)) {
    const digits = scalarString(c).replace(/\D/g, '');
    if (!digits) throw fail(c, 'expected digits');
    const t: Target = { expr: sql`${contacts.phoneNational}`, kind: 'text', cost: COST.promoted };
    return { where: c.op === 'starts_with' ? sql`${contacts.phoneNational} like ${digits + '%'}` : textOp({ ...c, value: digits }, t), cost: c.op === 'starts_with' ? COST.promoted : COST.scan };
  }
  throw fail(c, 'unsupported operator for phone');
}

function compileTags(c: FilterCondition): { where: SQL; cost: number } {
  const cost = COST.tags;
  const anyTag = sql`exists (select 1 from ${contactTags} ct where ct.contact_id = ${contacts.id})`;
  if (c.op === 'is_empty') return { where: sql`not ${anyTag}`, cost };
  if (c.op === 'is_not_empty') return { where: anyTag, cost };
  if (c.op !== 'has_any' && c.op !== 'has_all' && c.op !== 'has_none') throw fail(c, 'tags support has_any/has_all/has_none/is_empty/is_not_empty');
  const values = [...new Set(list(c).map(v => String(v).trim()).filter(Boolean))];
  if (!values.length) throw fail(c, 'expected at least one tag');
  const byId = values.every(isUuid);
  const match = byId ? sql`t.id = any(${pgArray(values, 'uuid')})` : sql`t.name_normalized = any(${pgArray(values.map(v => v.toLowerCase()), 'text')})`;
  const matching = sql`select 1 from ${contactTags} ct join ${tags} t on t.id = ct.tag_id where ct.contact_id = ${contacts.id} and ${match}`;
  if (c.op === 'has_any') return { where: sql`exists (${matching})`, cost };
  if (c.op === 'has_none') return { where: sql`not exists (${matching})`, cost };
  return { where: sql`(select count(distinct t.id) from ${contactTags} ct join ${tags} t on t.id = ct.tag_id where ct.contact_id = ${contacts.id} and ${match}) = ${values.length}`, cost };
}

/**
 * Money asked of one contact at a time, the same shape as the engagement counters: a lookup on
 * `payments_contact_ix` per candidate row, so pair it with something selective on a big list.
 * A contact with no payments totals zero rather than dropping out of a comparison.
 */
const paymentAgg = (agg: SQL, kind: Target['kind'], zeroWhenMissing: boolean): Target => {
  const sub = sql`(select ${agg} from ${payments} where ${payments.contactId} = ${contacts.id})`;
  return { expr: zeroWhenMissing ? sql`coalesce(${sub}, 0)` : sub, kind, cost: COST.related };
};

/** "Has a payment whose product/provider is …", driven from the far smaller payments table. */
function compilePaymentText(c: FilterCondition, column: PgColumn, field: string): { where: SQL; cost: number } {
  const cost = COST.related;
  const any = sql`select p.contact_id from ${payments} p where p.contact_id is not null`;
  if (c.op === 'is_empty' || c.op === 'not_exists') return { where: sql`${contacts.id} not in (${any})`, cost };
  if (c.op === 'is_not_empty' || c.op === 'exists') return { where: sql`${contacts.id} in (${any})`, cost };
  const raw = Array.isArray(c.value) ? c.value : [c.value];
  const values = raw.map(v => String(v ?? '').trim()).filter(Boolean);
  if (!values.length) throw fail(c, `expected a ${field} to match`);
  const col = sql`p.${sql.raw(column.name)}`;
  const lowered = values.map(v => v.toLowerCase());
  const match: Record<string, SQL | undefined> = {
    eq: sql`lower(${col}) = any(${pgArray(lowered, 'text')})`,
    neq: sql`lower(${col}) = any(${pgArray(lowered, 'text')})`,
    contains: sql`${col} ilike any(${pgArray(lowered.map(v => `%${likeEscape(v)}%`), 'text')})`,
    not_contains: sql`${col} ilike any(${pgArray(lowered.map(v => `%${likeEscape(v)}%`), 'text')})`,
    starts_with: sql`${col} ilike any(${pgArray(lowered.map(v => `${likeEscape(v)}%`), 'text')})`,
    ends_with: sql`${col} ilike any(${pgArray(lowered.map(v => `%${likeEscape(v)}`), 'text')})`,
  };
  const predicate = match[c.op];
  if (!predicate) throw fail(c, `${field} supports eq/neq/contains/not_contains/starts_with/ends_with/is_empty/is_not_empty`);
  const negated = c.op === 'neq' || c.op === 'not_contains';
  return { where: negated ? sql`${contacts.id} not in (${any} and ${predicate})` : sql`${contacts.id} in (${any} and ${predicate})`, cost };
}

/**
 * Matches on what the contact actually sent. Written as a semi-join rather than a correlated
 * exists so the planner drives from `inbound_messages` — a few thousand replies — instead of
 * probing it once per contact row.
 */
function compileReplyText(c: FilterCondition): { where: SQL; cost: number } {
  const cost = COST.related;
  const anyText = sql`select im.contact_id from ${inboundMessages} im where im.contact_id is not null`;
  if (c.op === 'is_empty' || c.op === 'not_exists') return { where: sql`${contacts.id} not in (${anyText} and im.text_body is not null)`, cost };
  if (c.op === 'is_not_empty' || c.op === 'exists') return { where: sql`${contacts.id} in (${anyText} and im.text_body is not null)`, cost };
  const raw = Array.isArray(c.value) ? c.value : [c.value];
  const values = raw.map(v => String(v ?? '').trim()).filter(Boolean);
  if (!values.length) throw fail(c, 'expected a reply to match');
  const lowered = values.map(v => v.toLowerCase());
  const match: Record<string, SQL | undefined> = {
    eq: sql`lower(im.text_body) = any(${pgArray(lowered, 'text')})`,
    neq: sql`lower(im.text_body) = any(${pgArray(lowered, 'text')})`,
    contains: sql`im.text_body ilike any(${pgArray(lowered.map(v => `%${likeEscape(v)}%`), 'text')})`,
    not_contains: sql`im.text_body ilike any(${pgArray(lowered.map(v => `%${likeEscape(v)}%`), 'text')})`,
    starts_with: sql`im.text_body ilike any(${pgArray(lowered.map(v => `${likeEscape(v)}%`), 'text')})`,
    ends_with: sql`im.text_body ilike any(${pgArray(lowered.map(v => `%${likeEscape(v)}`), 'text')})`,
  };
  const predicate = match[c.op];
  if (!predicate) throw fail(c, 'reply_text supports eq/neq/contains/not_contains/starts_with/ends_with/is_empty/is_not_empty');
  const matching = sql`${anyText} and ${predicate}`;
  const negated = c.op === 'neq' || c.op === 'not_contains';
  return { where: negated ? sql`${contacts.id} not in (${matching})` : sql`${contacts.id} in (${matching})`, cost };
}

// ---------- value helpers ----------
function boolFlag(c: FilterCondition, truthy: SQL): SQL {
  if (c.op !== 'eq' && c.op !== 'neq') throw fail(c, 'supports eq/neq with a boolean');
  if (typeof c.value !== 'boolean') throw fail(c, 'expected a boolean value');
  return (c.value === (c.op === 'eq')) ? truthy : sql`not (${truthy})`;
}
function list(c: FilterCondition): unknown[] {
  if (!Array.isArray(c.value) || !c.value.length) throw fail(c, 'expected a non-empty array');
  if (c.value.length > 1000) throw fail(c, 'at most 1000 values');
  return c.value;
}
function scalarString(c: FilterCondition): string {
  if (typeof c.value !== 'string' || !c.value.length) throw fail(c, 'expected a non-empty string');
  return c.value;
}
function scalar(c: FilterCondition, t: Target): unknown {
  if (c.value === undefined || c.value === null || Array.isArray(c.value)) throw fail(c, 'expected a scalar value');
  return coerce(c, t, c.value);
}
function coerce(c: FilterCondition, t: Target, v: unknown): unknown {
  switch (t.kind) {
    case 'uuid': if (typeof v !== 'string' || !isUuid(v)) throw fail(c, 'expected a uuid'); return v;
    case 'number': { const n = typeof v === 'number' ? v : Number(v); if (!Number.isFinite(n)) throw fail(c, 'expected a number'); return n; }
    case 'boolean': if (typeof v !== 'boolean') throw fail(c, 'expected a boolean'); return v;
    case 'date': case 'datetime': {
      const d = v instanceof Date ? v : new Date(String(v));
      if (Number.isNaN(d.getTime())) throw fail(c, 'expected an ISO date');
      return t.kind === 'date' ? d.toISOString().slice(0, 10) : d.toISOString();
    }
    default: if (typeof v !== 'string' && typeof v !== 'number') throw fail(c, 'expected a string'); return String(v);
  }
}
function arrayParam(arr: unknown[], t: Target): SQL {
  const type = { uuid: 'uuid', number: 'numeric', date: 'date', datetime: 'timestamptz', boolean: 'boolean', text: 'text', enum: 'contact_lifecycle' } as const;
  return pgArray(arr, type[t.kind]);
}
