import type { ContactLifecycle } from '@aoe/shared';
import { cleanText, normalisePhone, slugKey, toEmail } from '@aoe/normaliser';
import { AppError, badRequest } from '../../lib/errors.js';
import type { FieldDef, FieldResolver } from '../custom-fields/registry.js';
import { coerceValue, toColumnValue, type FieldValue } from '../custom-fields/values.js';
import { cleanerPhone, nameHasSpecialChars } from './cleaner.js';
import { CORE_TARGETS, SHEET_ROW_HEADER, type Constants, type CoreTarget, type ImportOptions, type Mapping } from './schemas.js';

const ALIASES: Record<string, CoreTarget> = {
  name: 'name', full_name: 'name', fullname: 'name', contact_name: 'name', customer_name: 'name', first_name: 'name',
  email: 'email', email_address: 'email', e_mail: 'email', mail: 'email', email_id: 'email',
  phone: 'phone', mobile: 'phone', mobile_number: 'phone', mobile_no: 'phone', phone_number: 'phone', phone_no: 'phone', contact_number: 'phone', contact_no: 'phone', number: 'phone', cell: 'phone',
  whatsapp: 'whatsapp', whatsapp_number: 'whatsapp', whatsapp_mobile: 'whatsapp', whatsapp_no: 'whatsapp', wa_number: 'whatsapp', wa: 'whatsapp',
  lifecycle: 'lifecycle', flag: 'lifecycle', contact_type: 'lifecycle', stage: 'lifecycle',
  tags: 'tags', tag: 'tags', labels: 'tags', label: 'tags',
};

/** Header → target guess: core aliases first, then custom-field definitions by key or label. */
export function suggestMapping(headers: string[], resolver: FieldResolver): Mapping {
  const out: Mapping = {};
  const taken = new Set<string>();
  for (const h of headers) {
    const key = slugKey(h);
    const core = ALIASES[key];
    const def = core ? undefined : (resolver.resolve(h) ?? resolver.byKey(key));
    const target = core ?? (def ? `cf.${def.key}` : null);
    if (target && !taken.has(target)) { out[h] = target; taken.add(target); } else out[h] = null;
  }
  return out;
}

/** Targets a fixed value may fill: identity comes from the sheet, never from a constant. */
const CONSTANT_CORE = ['name', 'lifecycle', 'tags'] as const;
type ConstantCore = (typeof CONSTANT_CORE)[number];
export interface MappingPlan {
  core: Partial<Record<CoreTarget, number>>;
  fields: { index: number; def: FieldDef }[];
  /** Fixed values, already validated; `fields` carry the coerced value ready to store. */
  constants: { core: Partial<Record<ConstantCore, string>>; fields: { def: FieldDef; value: FieldValue }[] };
}
/** the owner's sheet formula: a name with anything but a–z, A–Z, space or period is flagged. */
export const hasSpecialChars = (name: string | null): boolean => name !== null && /[^a-zA-Z .]/.test(name);

/** Resolves a saved mapping against the headers; `cf:new:` targets must already have been materialised into `cf.<key>`. */
export function compileMapping(headers: string[], mapping: Mapping, resolver: FieldResolver, constants: Constants = {}): MappingPlan {
  const plan: MappingPlan = { core: {}, fields: [], constants: { core: {}, fields: [] } };
  for (const [header, target] of Object.entries(mapping)) {
    if (!target) continue;
    if (header === SHEET_ROW_HEADER) throw badRequest(`"${SHEET_ROW_HEADER}" is the sheet row number and cannot be imported`);
    const index = headers.indexOf(header);
    if (index < 0) throw badRequest(`Mapping refers to unknown column "${header}"`, { header });
    if ((CORE_TARGETS as readonly string[]).includes(target)) {
      const t = target as CoreTarget;
      if (plan.core[t] !== undefined) throw badRequest(`Two columns are mapped to "${t}"`, { target });
      plan.core[t] = index;
      continue;
    }
    if (!target.startsWith('cf.')) throw badRequest(`Unsupported mapping target "${target}"`, { target });
    const def = resolver.byKey(target.slice(3));
    if (!def) throw badRequest(`Unknown custom field "${target.slice(3)}"`, { target });
    if (plan.fields.some(f => f.def.key === def.key)) throw badRequest(`Two columns are mapped to "${target}"`, { target });
    plan.fields.push({ index, def });
  }
  if (plan.core.phone === undefined && plan.core.email === undefined) throw badRequest('Map a phone or an email column');
  for (const [target, value] of Object.entries(constants)) {
    if ((CORE_TARGETS as readonly string[]).includes(target)) {
      if (!(CONSTANT_CORE as readonly string[]).includes(target)) throw badRequest(`"${target}" must come from a column, not a fixed value`, { target });
      if (plan.core[target as CoreTarget] !== undefined) throw badRequest(`"${target}" has both a column and a fixed value`, { target });
      plan.constants.core[target as ConstantCore] = value;
      continue;
    }
    if (!target.startsWith('cf.')) throw badRequest(`Unsupported fixed-value target "${target}"`, { target });
    const def = resolver.byKey(target.slice(3));
    if (!def) throw badRequest(`Unknown custom field "${target.slice(3)}"`, { target });
    if (plan.fields.some(f => f.def.key === def.key)) throw badRequest(`"${target}" has both a column and a fixed value`, { target });
    try { plan.constants.fields.push({ def, value: coerceValue(def, value) }); }
    catch (e) { throw badRequest(`Fixed value for "${def.label}" is not valid: ${e instanceof AppError ? e.message : String(e)}`, { target }); }
  }
  return plan;
}

export interface ImportRow {
  name: string | null; lifecycle: ContactLifecycle;
  /** True when the CSV row carried a lifecycle: updates only overwrite the stored one in that case. */
  lifecycleFromCsv: boolean;
  email: string | null; emailRaw: string | null;
  phoneE164: string | null; phoneNational: string | null; phoneCountry: string | null; phoneIsMobile: boolean | null; phoneRaw: string | null;
  whatsappE164: string | null; whatsappRaw: string | null;
  tags: string[]; columns: Record<string, string | null>; attributes: Record<string, FieldValue>;
  /** Data Cleaner: the mobile got 91 in front / fails the 91[6-9] rule (judged after the duplicate check). */
  phonePrefixed?: boolean; phoneInvalid?: boolean;
}
export type RowResult = { ok: true; row: ImportRow } | { ok: false; code: string; message: string };

type CountryCode = Parameters<typeof normalisePhone>[1];
const LIFECYCLES: Record<string, ContactLifecycle> = { lead: 'lead', leads: 'lead', customer: 'customer', customers: 'customer', webinar_lead: 'webinar_lead', webinar_leads: 'webinar_lead', webinarleads: 'webinar_lead', webinarlead: 'webinar_lead' };
const splitTags = (v: string) => v.split(/[|;,]/).map(s => s.trim()).filter(Boolean);
const fail = (code: string, message: string): RowResult => ({ ok: false, code, message });

/** Normalises one CSV record through @aoe/normaliser and the custom-field coercion rules. Never throws. */
export function normaliseImportRow(values: string[], plan: MappingPlan, options: ImportOptions): RowResult {
  const at = (i: number | undefined) => (i === undefined ? '' : (values[i] ?? '').trim());
  const rawPhone = at(plan.core.phone), rawEmail = at(plan.core.email), rawWa = at(plan.core.whatsapp);
  const fixed = plan.constants;
  const row: ImportRow = {
    name: cleanText(at(plan.core.name)) ?? cleanText(fixed.core.name), lifecycle: options.lifecycle, lifecycleFromCsv: false, email: null, emailRaw: null,
    phoneE164: null, phoneNational: null, phoneCountry: null, phoneIsMobile: null, phoneRaw: null, whatsappE164: null, whatsappRaw: null,
    tags: [...options.tags, ...splitTags(at(plan.core.tags)), ...splitTags(fixed.core.tags ?? '')], columns: {}, attributes: {},
  };
  if (options.cleanerRules) {
    if (row.name && nameHasSpecialChars(row.name)) return fail('name_special_chars', `Name "${row.name}" has characters other than letters, spaces and periods`);
    if (!rawPhone) return fail('mobile_length', 'No mobile number');
    {
      const c = cleanerPhone(rawPhone);
      if (!c.ok) return fail(c.code, c.message);
      Object.assign(row, { phoneE164: c.e164, phoneNational: c.digits.slice(2), phoneCountry: 'IN', phoneIsMobile: true, phoneRaw: rawPhone, phonePrefixed: c.prefixed, phoneInvalid: c.invalid });
    }
  } else if (rawPhone) {
    const p = normalisePhone(rawPhone, options.defaultCountry as CountryCode);
    if (!p.ok) return fail('invalid_phone', `Invalid phone "${rawPhone}" (${p.reason})`);
    Object.assign(row, { phoneE164: p.value!.e164, phoneNational: p.value!.national, phoneCountry: p.value!.country, phoneIsMobile: p.value!.isMobile, phoneRaw: rawPhone });
  }
  if (rawEmail) {
    const e = toEmail(rawEmail);
    // The Data Cleaner judges people by their mobile; a bad email is left out, not the person.
    if (!e && !options.cleanerRules) return fail('invalid_email', `Invalid email "${rawEmail}"`);
    row.email = e; row.emailRaw = rawEmail;
  }
  if (!row.phoneE164 && !row.email) return fail('missing_identity', 'Row has neither a valid phone nor a valid email');
  if (rawWa) {
    const w = normalisePhone(rawWa, options.defaultCountry as CountryCode);
    if (!w.ok) return fail('invalid_whatsapp', `Invalid WhatsApp number "${rawWa}" (${w.reason})`);
    if (w.value!.e164 !== row.phoneE164) { row.whatsappE164 = w.value!.e164; row.whatsappRaw = rawWa; }
  }
  const rawLc = at(plan.core.lifecycle) || (fixed.core.lifecycle ?? '');
  if (rawLc) {
    const lc = LIFECYCLES[slugKey(rawLc)];
    if (!lc) return fail('invalid_lifecycle', `Unknown lifecycle "${rawLc}"`);
    row.lifecycle = lc; row.lifecycleFromCsv = true;
  }
  for (const { index, def } of plan.fields) {
    const raw = at(index);
    if (!raw) continue;
    let value: FieldValue;
    try { value = coerceValue(def, raw); } catch (e) { return fail('invalid_value', e instanceof AppError ? e.message : String(e)); }
    if (def.storage === 'column' && def.columnName) row.columns[def.columnName] = toColumnValue(value);
    else if (value !== null) row.attributes[def.key] = value;
  }
  for (const { def, value } of fixed.fields) {
    if (def.storage === 'column' && def.columnName) row.columns[def.columnName] = toColumnValue(value);
    else if (value !== null) row.attributes[def.key] = value;
  }
  return { ok: true, row };
}
