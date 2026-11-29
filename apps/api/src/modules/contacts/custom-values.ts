import { sql, type SQL } from 'drizzle-orm';
import { contacts } from '@aoe/db';
import { badRequest } from '../../lib/errors.js';
import { pgArray } from '../../lib/sql.js';
import { contactColumn, type FieldDef, type FieldResolver } from '../custom-fields/registry.js';
import { coerceValue, fromStored, MASKED_VALUE, toColumnValue, type FieldValue } from '../custom-fields/values.js';

type ContactRow = typeof contacts.$inferSelect;
/** Promoted custom-field columns are all `text`, keyed by the row property (e.g. `leadSource`). */
export type ColumnPatch = Record<string, string | null>;
/** The column patch as an insert/update fragment; keys come from the registry so the cast is safe. */
export const columnsAsRow = (p: ColumnPatch | undefined): Partial<typeof contacts.$inferInsert> => (p ?? {}) as Partial<typeof contacts.$inferInsert>;

/** Storage-transparent write plan for a `customFields` payload: promoted keys → columns, the rest → jsonb merge/remove. */
export interface CustomFieldPatch {
  columns: ColumnPatch;
  attributesSet: Record<string, FieldValue>;
  attributesRemove: string[];
  /** `{ key: [before, after] }` for the activity timeline; filled by `diffCustomFields`. */
  changes: Record<string, [FieldValue, FieldValue]>;
}

export interface UnknownKeyHandler { (label: string): Promise<FieldDef> }

/** Resolves keys (or labels) through the registry, coerces values, and routes them by storage. Unknown keys → 400 unless `onUnknown` creates them. */
export async function planCustomFields(input: Record<string, unknown>, resolver: FieldResolver, onUnknown?: UnknownKeyHandler): Promise<CustomFieldPatch> {
  const patch: CustomFieldPatch = { columns: {}, attributesSet: {}, attributesRemove: [], changes: {} };
  for (const [rawKey, rawValue] of Object.entries(input)) {
    if (rawValue === MASKED_VALUE) continue;
    let def = resolver.resolve(rawKey);
    if (!def) {
      if (!onUnknown) throw badRequest(`Unknown custom field "${rawKey}"`, { field: rawKey, hint: 'pass createUnknownFields=true to auto-create it' });
      def = await onUnknown(rawKey);
    }
    const value = coerceValue(def, rawValue);
    if (def.storage === 'column') {
      const col = def.columnName ? contactColumn(def.columnName) : undefined;
      if (!col) throw badRequest(`Custom field "${def.key}" has no mapped column`);
      patch.columns[col.prop] = toColumnValue(value);
    } else if (value === null) {
      patch.attributesRemove.push(def.key);
    } else {
      patch.attributesSet[def.key] = value;
    }
  }
  return patch;
}

/** `attributes` UPDATE expression for a patch: removes cleared keys, merges the rest. Undefined when jsonb is untouched. */
export function attributesExpr(p: CustomFieldPatch): SQL | undefined {
  if (!p.attributesRemove.length && !Object.keys(p.attributesSet).length) return undefined;
  const base = p.attributesRemove.length ? sql`(${contacts.attributes} - ${pgArray(p.attributesRemove, 'text')})` : sql`${contacts.attributes}`;
  return Object.keys(p.attributesSet).length ? sql`${base} || ${JSON.stringify(p.attributesSet)}::jsonb` : base;
}

/** Reads every active definition's value off a contact row, masking sensitive ones for non-admins. Nulls are omitted. */
export function readCustomFields(row: ContactRow, resolver: FieldResolver, opts: { maskSensitive: boolean; keys?: Set<string> }): Record<string, FieldValue> {
  const out: Record<string, FieldValue> = {};
  for (const def of resolver.all()) {
    if (opts.keys && !opts.keys.has(def.key)) continue;
    const v = readOne(row, def);
    if (v === null) continue;
    out[def.key] = def.isSensitive && opts.maskSensitive ? MASKED_VALUE : v;
  }
  return out;
}

export function readOne(row: ContactRow, def: FieldDef): FieldValue {
  if (def.storage === 'column') {
    const col = def.columnName ? contactColumn(def.columnName) : undefined;
    return col ? fromStored(def, row[col.prop]) : null;
  }
  return fromStored(def, row.attributes[def.key]);
}

/** Computes `[before, after]` pairs against the current row so callers can log `field_changed` activities and skip no-ops. */
export function diffCustomFields(row: ContactRow, patch: CustomFieldPatch, resolver: FieldResolver): CustomFieldPatch {
  const changes: Record<string, [FieldValue, FieldValue]> = {};
  const consider = (key: string, after: FieldValue) => {
    const def = resolver.byKey(key);
    if (!def) return;
    const before = readOne(row, def);
    if (before !== after) changes[key] = [before, after];
  };
  for (const def of resolver.all()) {
    if (def.storage !== 'column' || !def.columnName) continue;
    const col = contactColumn(def.columnName);
    if (col && col.prop in patch.columns) consider(def.key, fromStored(def, patch.columns[col.prop]));
  }
  for (const [k, v] of Object.entries(patch.attributesSet)) consider(k, v);
  for (const k of patch.attributesRemove) consider(k, null);
  return { ...patch, changes };
}
