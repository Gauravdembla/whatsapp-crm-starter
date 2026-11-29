import { z } from 'zod';
import { WEBINAR_ROLES } from '@aoe/shared';
import { TAG_PREFIX_FORMATS } from '../../lib/webinar-format.js';

const str = z.string().max(2000).nullable().optional();
const isValidTz = (tz: string) => { try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; } };

export const webinarDto = z.object({
  id: z.string().uuid(), legacyId: z.string().nullable(), programCode: z.string(), role: z.enum(WEBINAR_ROLES),
  webinarId: z.string().nullable(), programName: z.string().nullable(), eventType: z.string().nullable(), duration: z.string().nullable(),
  template: z.string().nullable(), waGroupLink: z.string().nullable(), waGroupName: z.string().nullable(),
  registrationLink: z.string().nullable(), joiningLink: z.string().nullable(),
  startsAt: z.date().nullable(), tz: z.string(), dayLabel: z.string().nullable(), dateLabel: z.string().nullable(), timeLabel: z.string().nullable(),
  tag: z.string().nullable(), tagLocked: z.boolean(), tagRuleId: z.string().uuid().nullable(),
  transitionAt: z.date().nullable(), successorId: z.string().uuid().nullable(), transitionJobId: z.string().nullable(),
  custom: z.record(z.string(), z.unknown()), createdBy: z.string().uuid().nullable(), createdAt: z.date(), updatedAt: z.date(),
});
export type WebinarDto = z.infer<typeof webinarDto>;

/** Adds the field names the old CRM exposed so n8n/Flowmattic flows keep working. */
export const publicWebinarDto = webinarDto.extend({
  webinardate: z.string().nullable(), programcode: z.string(), programname: z.string().nullable(), webinarid: z.string().nullable(),
  day: z.string().nullable(), date: z.string().nullable(), time: z.string().nullable(), webinartag: z.string().nullable(),
  eventtype: z.string().nullable(), wagrouplink: z.string().nullable(), wagroupname: z.string().nullable(),
  webinarregistrationlink: z.string().nullable(), joininglink: z.string().nullable(), transitiontime: z.date().nullable(),
  futurewebinarid: z.string().nullable(), customFields: z.record(z.string(), z.unknown()),
});
export type PublicWebinarDto = z.infer<typeof publicWebinarDto>;

const webinarFields = z.object({
  webinarId: str, programName: str, eventType: str, duration: str, template: str, waGroupLink: str, waGroupName: str,
  registrationLink: str, joiningLink: str,
  startsAt: z.coerce.date().nullable().optional(),
  tz: z.string().refine(isValidTz, 'Unknown time zone').optional(),
  tag: z.string().max(200).nullable().optional(), tagLocked: z.boolean().optional(), tagRuleId: z.string().uuid().nullable().optional(),
  transitionAt: z.coerce.date().nullable().optional(), successorId: z.string().uuid().nullable().optional(),
  custom: z.record(z.string(), z.unknown()).optional(),
});
export const createWebinarBody = webinarFields.extend({ programCode: z.string().trim().min(1).max(64), role: z.enum(['future', 'current']).default('future') });
export const patchWebinarBody = webinarFields.extend({ programCode: z.string().trim().min(1).max(64).optional() });
export type CreateWebinarBody = z.infer<typeof createWebinarBody>;
export type PatchWebinarBody = z.infer<typeof patchWebinarBody>;

export const listWebinarsQuery = z.object({ role: z.enum(WEBINAR_ROLES).optional(), programCode: z.string().optional() });
export const currentWebinarQuery = z.object({ programCode: z.string().min(1) });

export const tagRuleDto = z.object({
  id: z.string().uuid(), name: z.string(), prefixFormat: z.string(), content: z.string(), suffix: z.string(), isDefault: z.boolean(),
  createdAt: z.date(), updatedAt: z.date(),
});
const ruleFields = { name: z.string().trim().min(1).max(100), prefixFormat: z.enum(TAG_PREFIX_FORMATS), content: z.string().trim().max(100), suffix: z.string().trim().max(100), isDefault: z.boolean() };
export const createTagRuleBody = z.object({ ...ruleFields, prefixFormat: ruleFields.prefixFormat.default(''), content: ruleFields.content.default(''), suffix: ruleFields.suffix.default(''), isDefault: ruleFields.isDefault.default(false) });
export const patchTagRuleBody = z.object(ruleFields).partial();
export const previewTagBody = z.object({
  rule: z.object({ prefixFormat: z.enum(TAG_PREFIX_FORMATS).default(''), content: z.string().default(''), suffix: z.string().default('') }),
  startsAt: z.coerce.date(), tz: z.string().refine(isValidTz, 'Unknown time zone').optional(),
});
export const previewTagResponse = z.object({ tag: z.string(), prefix: z.string() });
