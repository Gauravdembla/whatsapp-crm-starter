import { inArray, eq } from 'drizzle-orm';
import { contactTags, contacts, tags, type Db, type DbTx } from '@aoe/db';
import { toLegacyDigits } from '@aoe/normaliser';
import type { FieldResolver } from '../custom-fields/registry.js';
import type { TagRef } from '../tags/schemas.js';
import { readCustomFields } from './custom-values.js';
import type { ContactDto } from './schemas.js';

export type ContactRow = typeof contacts.$inferSelect;
export interface DtoOptions { maskSensitive: boolean; customFieldKeys?: Set<string> }

export function toContactDto(row: ContactRow, tagList: TagRef[], resolver: FieldResolver, opts: DtoOptions): ContactDto {
  const whatsapp = row.whatsappE164 ?? row.phoneE164;
  return {
    id: row.id, legacyId: row.legacyId, lifecycle: row.lifecycle, name: row.name, email: row.email,
    phone: row.phoneE164, phoneLegacy: row.phoneE164 ? toLegacyDigits(row.phoneE164) : null, phoneNational: row.phoneNational,
    phoneCountry: row.phoneCountry, phoneIsMobile: row.phoneIsMobile,
    whatsapp, whatsappLegacy: whatsapp ? toLegacyDigits(whatsapp) : null, personalisedAttachment: row.personalisedAttachment,
    tags: tagList, customFields: readCustomFields(row, resolver, { maskSensitive: opts.maskSensitive, keys: opts.customFieldKeys }),
    waExportCount: row.waExportCount, lastWaExportAt: row.lastWaExportAt, waBatchLabel: row.waBatchLabel,
    suppressed: row.suppressedAt !== null, suppressedAt: row.suppressedAt, ownerId: row.ownerId,
    createdAt: row.createdAt, updatedAt: row.updatedAt, deletedAt: row.deletedAt,
  };
}

/** Tags for a page of contacts in one query, keyed by contact id. */
export async function tagsFor(db: Db | DbTx, contactIds: string[]): Promise<Map<string, TagRef[]>> {
  const out = new Map<string, TagRef[]>();
  if (!contactIds.length) return out;
  const rows = await db.select({ contactId: contactTags.contactId, id: tags.id, name: tags.name, color: tags.color })
    .from(contactTags).innerJoin(tags, eq(tags.id, contactTags.tagId)).where(inArray(contactTags.contactId, contactIds)).orderBy(tags.name);
  for (const r of rows) {
    const list = out.get(r.contactId) ?? [];
    list.push({ id: r.id, name: r.name, color: r.color });
    out.set(r.contactId, list);
  }
  return out;
}

/** Projects a DTO onto the requested `fields` (top-level keys; `cf.<key>` selects custom fields). */
export function pickFields(dto: ContactDto, fields: string[] | undefined): Partial<ContactDto> {
  if (!fields?.length) return dto;
  const out: Partial<ContactDto> = {};
  const cfKeys = fields.filter(f => f.startsWith('cf.')).map(f => f.slice(3));
  for (const f of fields) {
    if (f.startsWith('cf.')) continue;
    if (f in dto) (out as Record<string, unknown>)[f] = dto[f as keyof ContactDto];
  }
  if (cfKeys.length || fields.includes('customFields')) {
    out.customFields = cfKeys.length ? Object.fromEntries(Object.entries(dto.customFields).filter(([k]) => cfKeys.includes(k))) : dto.customFields;
  }
  if (!('id' in out)) out.id = dto.id;
  return out;
}
