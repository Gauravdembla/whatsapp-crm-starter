import { z } from 'zod';

export const applyBody = z.object({
  text: z.string().min(20).max(200_000).describe('The email text, one notice or a forward of several'),
  subject: z.string().trim().max(300).nullable().optional(),
  receivedAt: z.coerce.date().optional(),
  messageId: z.string().trim().max(200).nullable().optional().describe('The mail\'s own id, so the same email delivered twice changes nothing'),
});
export const markedNotice = z.object({
  kind: z.enum(['spam', 'review_confirmed']), accountName: z.string(), number: z.string().nullable(), metaWabaId: z.string().nullable(), registryWabaId: z.string().nullable(),
  numbersMarked: z.array(z.string()), duplicate: z.boolean(),
});
export const applyResult = z.object({ parsed: z.number(), notices: z.array(markedNotice), rulesAdded: z.number(), numbersMarked: z.array(z.string()) });
export const noticeDto = z.object({
  id: z.string().uuid(), messageId: z.string().nullable(), receivedAt: z.date(), source: z.string(), subject: z.string().nullable(), kind: z.string(), accountName: z.string(),
  number: z.string().nullable(), metaWabaId: z.string().nullable(), registryWabaId: z.string().nullable(), numbersMarked: z.array(z.string()), excerpt: z.string().nullable(),
  clearedAt: z.date().nullable(), createdAt: z.date(),
});
export const noticesDto = z.object({ data: z.array(noticeDto), active: z.number(), webhook: z.object({ configured: z.boolean(), url: z.string() }) });
export const clearResult = z.object({ released: z.array(z.string()), kept: z.array(z.string()) });
export const tokenDto = z.object({ token: z.string().describe('Shown once; paste it into the Gmail script') });
