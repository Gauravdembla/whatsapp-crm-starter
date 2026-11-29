import { describe, it, expect } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';
import { compileFilter } from '../src/modules/contacts/filter-compiler.js';
import { makeResolver, type FieldDef } from '../src/modules/custom-fields/registry.js';
import type { FilterNode } from '../src/modules/contacts/schemas.js';
import { AppError } from '../src/lib/errors.js';

const def = (key: string, o: Partial<FieldDef> = {}): FieldDef => ({
  id: key, key, label: key, type: 'string', storage: 'jsonb', columnName: null, isSensitive: false, isSystem: false, showInTable: false, position: 0, options: null, description: null, ...o,
});
const resolver = makeResolver([
  def('lead_source', { label: 'Lead Source', storage: 'column', columnName: 'lead_source' }),
  def('city', { storage: 'column', columnName: 'city' }),
  def('webinar_tag', { label: 'Webinar Tag' }),
  def('score', { type: 'number' }),
  def('webinar_date', { type: 'date' }),
  def('joined_at', { type: 'datetime' }),
  def('vip', { type: 'boolean' }),
]);
const dialect = new PgDialect();
const render = (node: FilterNode) => {
  const c = compileFilter(node, resolver);
  const q = dialect.sqlToQuery(c.where);
  return { sql: q.sql, params: q.params, cost: c.cost, conditions: c.conditions };
};
const expectBad = (node: FilterNode, re: RegExp) => {
  try { compileFilter(node, resolver); } catch (e) { expect(e).toBeInstanceOf(AppError); expect((e as AppError).status).toBe(400); expect((e as AppError).message).toMatch(re); return; }
  throw new Error('expected a 400');
};

describe('filter compiler', () => {
  it('orders an AND group cheapest-first: flags, promoted columns, tags, jsonb, then ILIKE scans', () => {
    const r = render({ and: [
      { field: 'name', op: 'contains', value: 'rav' },
      { field: 'cf.webinar_tag', op: 'eq', value: '21Sep' },
      { field: 'tags', op: 'has_any', value: ['AOE - Gold Members'] },
      { field: 'cf.lead_source', op: 'eq', value: 'facebook' },
      { field: 'lifecycle', op: 'eq', value: 'lead' },
    ] });
    expect(r).toMatchSnapshot();
    const order = ['"contacts"."lifecycle"', '"contacts"."lead_source"', 'contact_tags', '"contacts"."attributes" @>', 'ilike'].map(s => r.sql.indexOf(s));
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(r.conditions).toBe(5);
  });

  it('supports nested OR inside AND and reports the group cost', () => {
    expect(render({ and: [
      { field: 'suppressed', op: 'eq', value: false },
      { or: [{ field: 'email', op: 'ends_with', value: '@gmail.com' }, { field: 'cf.city', op: 'in', value: ['Delhi', 'Mumbai'] }] },
    ] })).toMatchSnapshot();
  });

  it('compiles core fields: id in, email eq (case-insensitive), lifecycle in, wa_exported, dates', () => {
    expect(render({ and: [
      { field: 'id', op: 'in', value: ['019230c0-0000-7000-8000-000000000001'] },
      { field: 'email', op: 'eq', value: 'Person@Example.com' },
      { field: 'lifecycle', op: 'in', value: ['lead', 'customer'] },
      { field: 'wa_exported', op: 'eq', value: true },
      { field: 'created_at', op: 'gte', value: '2025-01-01T00:00:00Z' },
      { field: 'last_wa_export_at', op: 'is_empty' },
      { field: 'wa_batch_label', op: 'starts_with', value: '12-March' },
    ] })).toMatchSnapshot();
  });

  it('normalises phone values to E.164 and uses phone_national for prefix search', () => {
    expect(render({ or: [
      { field: 'phone', op: 'eq', value: '98765 43210' },
      { field: 'phone', op: 'in', value: ['+91 9876543211', '09876543212'] },
      { field: 'phone', op: 'starts_with', value: '987' },
      { field: 'phone', op: 'not_exists' },
    ] })).toMatchSnapshot();
  });

  it('compiles tag operators as EXISTS on contact_tags (names or ids)', () => {
    expect(render({ and: [
      { field: 'tags', op: 'has_all', value: ['Gold', 'Diamond'] },
      { field: 'tags', op: 'has_none', value: ['019230c0-0000-7000-8000-000000000001'] },
      { field: 'tags', op: 'is_empty' },
    ] })).toMatchSnapshot();
    expect(render({ field: 'tags', op: 'is_not_empty' }).sql).toContain('exists (select 1 from "contact_tags"');
  });

  it('casts jsonb values per definition type and uses GIN-friendly operators for exists/eq', () => {
    expect(render({ and: [
      { field: 'cf.score', op: 'gt', value: 5 },
      { field: 'cf.webinar_date', op: 'between', value: ['2025-01-01', '2025-01-31'] },
      { field: 'cf.joined_at', op: 'lt', value: '2025-06-01T00:00:00.000Z' },
      { field: 'cf.vip', op: 'eq', value: true },
      { field: 'cf.webinar_tag', op: 'exists' },
      { field: 'cf.webinar_tag', op: 'not_exists' },
      { field: 'cf.webinar_tag', op: 'is_empty' },
      { field: 'cf.webinar_tag', op: 'neq', value: 'x' },
      { field: 'cf.webinar_tag', op: 'not_contains', value: 'Sep' },
      { field: 'cf.Webinar Tag', op: 'starts_with', value: '21' },
    ] })).toMatchSnapshot();
  });

  it('compiles promoted column null/empty operators against the column', () => {
    expect(render({ and: [
      { field: 'cf.lead_source', op: 'is_not_empty' },
      { field: 'cf.lead_source', op: 'not_in', value: ['a', 'b'] },
      { field: 'cf.city', op: 'not_exists' },
    ] })).toMatchSnapshot();
  });

  it('rejects unknown fields, bad values, wrong operators, and limits', () => {
    expectBad({ field: 'nope', op: 'eq', value: 1 }, /unknown field/);
    expectBad({ field: 'cf.missing', op: 'eq', value: 1 }, /unknown custom field/);
    expectBad({ field: 'id', op: 'eq', value: 'not-a-uuid' }, /uuid/);
    expectBad({ field: 'cf.score', op: 'contains', value: '1' }, /string field/);
    expectBad({ field: 'name', op: 'gt', value: 'a' }, /number or date/);
    expectBad({ field: 'tags', op: 'eq', value: 'x' }, /has_any/);
    expectBad({ field: 'name', op: 'has_any', value: ['x'] }, /only apply to "tags"/);
    expectBad({ field: 'suppressed', op: 'eq', value: 'yes' }, /boolean/);
    expectBad({ field: 'cf.webinar_date', op: 'between', value: ['2025-01-01'] }, /\[from, to\]/);
    expectBad({ field: 'name', op: 'in', value: [] }, /non-empty array/);
    expectBad({ and: [{ and: [{ and: [{ and: [{ field: 'lifecycle', op: 'eq', value: 'lead' }] }] }] }] }, /nesting/);
    expectBad({ and: Array.from({ length: 21 }, () => ({ field: 'lifecycle', op: 'eq' as const, value: 'lead' })) }, /more than 20/);
  });
});
