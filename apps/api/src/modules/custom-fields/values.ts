import { badRequest } from '../../lib/errors.js';
import type { FieldDef } from './registry.js';

export const MASKED_VALUE = '••••••';
export type FieldValue = string | number | boolean | null;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TRUE = new Set(['true', 'yes', '1', 'y']);
const FALSE = new Set(['false', 'no', '0', 'n']);

/** Coerces an inbound value to the definition's type. `null`/'' clears the field. Throws 400 on type mismatch. */
export function coerceValue(def: FieldDef, raw: unknown): FieldValue {
  if (raw === null || raw === undefined) return null;
  const fail = (why: string) => badRequest(`Custom field "${def.key}": ${why}`, { field: def.key, type: def.type });
  switch (def.type) {
    case 'string': {
      if (typeof raw === 'object') throw fail('expected a string');
      const s = String(raw).trim();
      if (def.options?.length && s && !def.options.includes(s)) throw fail(`value must be one of ${def.options.join(', ')}`);
      return s === '' ? null : s;
    }
    case 'number': {
      if (typeof raw === 'string' && raw.trim() === '') return null;
      const n = typeof raw === 'number' ? raw : Number(String(raw).trim());
      if (!Number.isFinite(n)) throw fail('expected a number');
      return n;
    }
    case 'boolean': {
      if (typeof raw === 'boolean') return raw;
      const s = String(raw).trim().toLowerCase();
      if (s === '') return null;
      if (TRUE.has(s)) return true;
      if (FALSE.has(s)) return false;
      throw fail('expected a boolean');
    }
    case 'date': {
      const s = String(raw).trim();
      if (s === '') return null;
      const iso = s.length > 10 && !Number.isNaN(Date.parse(s)) ? new Date(s).toISOString().slice(0, 10) : s;
      if (!DATE_RE.test(iso) || Number.isNaN(Date.parse(iso))) throw fail('expected a date (YYYY-MM-DD)');
      return iso;
    }
    case 'datetime': {
      if (raw instanceof Date) return raw.toISOString();
      const s = String(raw).trim();
      if (s === '') return null;
      const t = Date.parse(s);
      if (Number.isNaN(t)) throw fail('expected an ISO datetime');
      return new Date(t).toISOString();
    }
  }
}

/** Promoted columns are all `text`; jsonb keeps the typed JSON value. */
export function toColumnValue(v: FieldValue): string | null {
  return v === null ? null : typeof v === 'string' ? v : String(v);
}

/** Reads a stored value back through the definition type (column text → typed). */
export function fromStored(def: FieldDef, stored: unknown): FieldValue {
  if (stored === null || stored === undefined) return null;
  if (def.storage === 'jsonb') return stored as FieldValue;
  try { return coerceValue(def, stored); } catch { return String(stored); }
}
