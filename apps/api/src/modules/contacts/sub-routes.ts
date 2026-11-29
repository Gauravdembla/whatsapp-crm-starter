import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { and, desc, eq, isNull, lt, or, sql } from 'drizzle-orm';
import { activities, contacts, courses, enrolments, notes, personalInformation } from '@aoe/db';
import { okResponse } from '../auth/schemas.js';
import { newId } from '../../lib/ids.js';
import { conflict, notFound } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { decodeCursor, encodeCursor } from '../../lib/cursor.js';
import { paged, pageQuery } from '../../lib/pagination.js';
import { recordActivities } from './activities.js';
import {
  activityDto, contactMessageDto, createActivityBody, createEnrolmentBody, createNoteBody, enrolmentDto, listActivitiesQuery, noteDto,
  patchNoteBody, personalInformationDto, putPersonalInformationBody, type ContactMessageDto,
} from './schemas.js';

/** `db.execute` hands back raw driver values, so the timestamps arrive as strings. */
interface ContactMessageRow {
  source: 'campaign' | 'external' | 'inbound'; row_id: string; key: string; wamid: string | null; status: string; text: string | null;
  campaign_id: string | null; campaign_name: string | null; template_name: string | null; provider_ref: string | null;
  sent_at: string | null; delivered_at: string | null; read_at: string | null; failed_at: string | null;
  error_code: number | null; error_title: string | null; error_detail: string | null; last_event_at: string;
}

const at = (v: string | null) => (v === null ? null : new Date(v));

const toMessageDto = (r: ContactMessageRow): ContactMessageDto => ({
  id: r.key, source: r.source, direction: r.source === 'inbound' ? 'inbound' : 'outbound',
  wamid: r.wamid, text: r.text, status: r.status as ContactMessageDto['status'],
  campaignId: r.campaign_id, campaignName: r.campaign_name, templateName: r.template_name, providerRef: r.provider_ref,
  sentAt: at(r.sent_at), deliveredAt: at(r.delivered_at), readAt: at(r.read_at), failedAt: at(r.failed_at),
  errorCode: r.error_code, errorTitle: r.error_title, errorDetail: r.error_detail, lastEventAt: new Date(r.last_event_at),
});

const idParam = z.object({ id: z.string().uuid() });

/** Notes, activities, enrolments and personal information live under /contacts/:id. */
const contactSubRoutes: FastifyPluginAsyncZod = async (app) => {
  const db = app.db;
  const read = app.requireScope('contacts:read');
  const write = app.requireScope('contacts:write');
  const userId = (req: { auth: { kind: string; id: string } | null }) => (req.auth?.kind === 'user' ? req.auth.id : null);

  async function assertContact(id: string) {
    const [c] = await db.select({ id: contacts.id }).from(contacts).where(and(eq(contacts.id, id), isNull(contacts.deletedAt))).limit(1);
    if (!c) throw notFound('Contact');
  }

  // ---- notes ----
  const N = ['contacts:notes'];
  app.get('/contacts/:id/notes', { preHandler: read, schema: { tags: N, params: idParam, response: { 200: z.array(noteDto) } } }, async (req) => {
    await assertContact(req.params.id);
    return db.select().from(notes).where(eq(notes.contactId, req.params.id)).orderBy(desc(notes.pinned), desc(notes.createdAt));
  });
  app.post('/contacts/:id/notes', { preHandler: write, schema: { tags: N, params: idParam, body: createNoteBody, response: { 201: noteDto } } }, async (req, reply) => {
    await assertContact(req.params.id);
    const [n] = await db.insert(notes).values({ id: newId(), contactId: req.params.id, body: req.body.body, pinned: req.body.pinned, createdBy: userId(req) }).returning();
    await recordActivities(db, req, [{ contactId: req.params.id, type: 'note_added', title: 'Note added', description: req.body.body.slice(0, 200), data: { noteId: n!.id } }]);
    reply.status(201);
    return n!;
  });
  app.patch('/contacts/:id/notes/:noteId', { preHandler: write, schema: { tags: N, params: idParam.extend({ noteId: z.string().uuid() }), body: patchNoteBody, response: { 200: noteDto } } }, async (req) => {
    const [n] = await db.update(notes).set({ ...(req.body.body !== undefined ? { body: req.body.body } : {}), ...(req.body.pinned !== undefined ? { pinned: req.body.pinned } : {}) })
      .where(and(eq(notes.id, req.params.noteId), eq(notes.contactId, req.params.id))).returning();
    if (!n) throw notFound('Note');
    return n;
  });
  app.delete('/contacts/:id/notes/:noteId', { preHandler: write, schema: { tags: N, params: idParam.extend({ noteId: z.string().uuid() }), response: { 200: okResponse } } }, async (req) => {
    const r = await db.delete(notes).where(and(eq(notes.id, req.params.noteId), eq(notes.contactId, req.params.id))).returning({ id: notes.id });
    if (!r.length) throw notFound('Note');
    return { ok: true as const };
  });

  // ---- activities ----
  const A = ['contacts:activities'];
  app.get('/contacts/:id/activities', { preHandler: read, schema: { tags: A, params: idParam, querystring: listActivitiesQuery, response: { 200: paged(activityDto) } } }, async (req) => {
    await assertContact(req.params.id);
    const c = decodeCursor<{ t: string; i: number }>(req.query.cursor);
    const rows = await db.select().from(activities).where(and(
      eq(activities.contactId, req.params.id),
      req.query.type ? eq(activities.type, req.query.type) : undefined,
      c ? or(lt(activities.occurredAt, new Date(c.t)), and(eq(activities.occurredAt, new Date(c.t)), lt(activities.id, c.i))) : undefined,
    )).orderBy(desc(activities.occurredAt), desc(activities.id)).limit(req.query.limit + 1);
    const hasMore = rows.length > req.query.limit;
    const data = rows.slice(0, req.query.limit);
    const last = data.at(-1);
    return { data, pageInfo: { hasMore, nextCursor: hasMore && last ? encodeCursor({ t: last.occurredAt.toISOString(), i: last.id }) : null } };
  });
  app.post('/contacts/:id/activities', { preHandler: write, schema: { tags: A, params: idParam, body: createActivityBody, response: { 201: activityDto } } }, async (req, reply) => {
    await assertContact(req.params.id);
    await recordActivities(db, req, [{ contactId: req.params.id, type: 'custom', title: req.body.title, description: req.body.description ?? null, data: req.body.data ?? null, ...(req.body.occurredAt ? { occurredAt: req.body.occurredAt } : {}) }]);
    const [row] = await db.select().from(activities).where(eq(activities.contactId, req.params.id)).orderBy(desc(activities.id)).limit(1);
    reply.status(201);
    return row!;
  });

  // ---- messages ----
  const M = ['contacts:messages'];
  app.get('/contacts/:id/messages', {
    preHandler: read,
    schema: {
      tags: M, summary: "One contact's WhatsApp messages, newest first",
      description: 'Campaign sends and messages sent outside this CRM in one list. Keyset-paginated on `(lastEventAt desc, id desc)`.',
      params: idParam, querystring: pageQuery, response: { 200: paged(contactMessageDto) },
    },
  }, async (req) => {
    await assertContact(req.params.id);
    const c = decodeCursor<{ t: string; k: string }>(req.query.cursor);
    const rows = await db.execute(sql`
      with merged as (
        select 'campaign' as source, cr.id::text as row_id, cr.wamid, cr.status::text as status, null::text as text,
               c.id::text as campaign_id, c.name as campaign_name, null::text as template_name, cr.provider_ref,
               cr.sent_at, cr.delivered_at, cr.read_at, cr.failed_at, cr.error_code, cr.error_title, cr.error_detail,
               coalesce(cr.last_event_at, cr.created_at) as last_event_at
        from campaign_recipients cr join campaigns c on c.id = cr.campaign_id
        where cr.contact_id = ${req.params.id}
        union all
        select 'external', em.id::text, em.wamid, em.status::text, null,
               null, em.campaign_label, em.template_name, em.provider_ref,
               em.sent_at, em.delivered_at, em.read_at, em.failed_at, em.error_code, em.error_title, em.error_detail, em.last_event_at
        from external_messages em where em.contact_id = ${req.params.id}
        union all
        select 'inbound', im.id::text, im.wamid, 'received', im.text_body,
               null, null, null, null,
               null, null, null, null, null, null, null, im.received_at
        from inbound_messages im where im.contact_id = ${req.params.id}
      )
      select *, source || ':' || row_id as key from merged
      where ${c ? sql`(last_event_at, source || ':' || row_id) < (${new Date(c.t)}::timestamptz, ${c.k})` : sql`true`}
      order by last_event_at desc, source || ':' || row_id desc
      limit ${req.query.limit + 1}`);
    const all = rows.rows as unknown as ContactMessageRow[];
    const hasMore = all.length > req.query.limit;
    const data = all.slice(0, req.query.limit).map(toMessageDto);
    const last = all[data.length - 1];
    return { data, pageInfo: { hasMore, nextCursor: hasMore && last ? encodeCursor({ t: new Date(last.last_event_at).toISOString(), k: last.key }) : null } };
  });

  // ---- enrolments ----
  const E = ['contacts:enrolments'];
  const enrolmentSelect = { id: enrolments.id, contactId: enrolments.contactId, status: enrolments.status, enrolledAt: enrolments.enrolledAt, completedAt: enrolments.completedAt, source: enrolments.source, externalRef: enrolments.externalRef, course: { id: courses.id, name: courses.name, code: courses.code } };
  app.get('/contacts/:id/enrolments', { preHandler: read, schema: { tags: E, params: idParam, response: { 200: z.array(enrolmentDto) } } }, async (req) => {
    await assertContact(req.params.id);
    return db.select(enrolmentSelect).from(enrolments).innerJoin(courses, eq(courses.id, enrolments.courseId)).where(eq(enrolments.contactId, req.params.id)).orderBy(desc(enrolments.enrolledAt));
  });
  app.post('/contacts/:id/enrolments', { preHandler: write, schema: { tags: E, params: idParam, body: createEnrolmentBody, response: { 201: enrolmentDto } } }, async (req, reply) => {
    await assertContact(req.params.id);
    const [course] = await db.select().from(courses).where(eq(courses.id, req.body.courseId)).limit(1);
    if (!course) throw notFound('Course');
    const [dupe] = await db.select({ id: enrolments.id }).from(enrolments).where(and(eq(enrolments.contactId, req.params.id), eq(enrolments.courseId, course.id))).limit(1);
    if (dupe) throw conflict('already_enrolled', 'Contact is already enrolled in this course', { existingId: dupe.id });
    const id = newId();
    await db.insert(enrolments).values({
      id, contactId: req.params.id, courseId: course.id, status: req.body.status, ...(req.body.enrolledAt ? { enrolledAt: req.body.enrolledAt } : {}),
      completedAt: req.body.completedAt ?? null, source: req.body.source ?? null, externalRef: req.body.externalRef ?? null,
    });
    await recordActivities(db, req, [{ contactId: req.params.id, type: 'course_enrolled', title: `Enrolled: ${course.name}`, data: { courseId: course.id, enrolmentId: id } }]);
    await audit(db, req, { action: 'contact.enrol', entityType: 'contact', entityId: req.params.id, changes: { after: { courseId: course.id } } });
    const [row] = await db.select(enrolmentSelect).from(enrolments).innerJoin(courses, eq(courses.id, enrolments.courseId)).where(eq(enrolments.id, id)).limit(1);
    reply.status(201);
    return row!;
  });
  app.delete('/contacts/:id/enrolments/:enrolmentId', { preHandler: write, schema: { tags: E, params: idParam.extend({ enrolmentId: z.string().uuid() }), response: { 200: okResponse } } }, async (req) => {
    const r = await db.delete(enrolments).where(and(eq(enrolments.id, req.params.enrolmentId), eq(enrolments.contactId, req.params.id))).returning({ id: enrolments.id });
    if (!r.length) throw notFound('Enrolment');
    await audit(db, req, { action: 'contact.unenrol', entityType: 'contact', entityId: req.params.id, changes: { before: { enrolmentId: req.params.enrolmentId } } });
    return { ok: true as const };
  });

  // ---- personal information ----
  const P = ['contacts:personal-information'];
  const emptyPi = (contactId: string) => ({ contactId, onWhatsapp: null, hubLoggedIn: null, inTelegramGroup: null, health: null, money: null, career: null, relationship: null, emotion: null, spirituality: null, remark: null, updatedBy: null, updatedAt: null });
  app.get('/contacts/:id/personal-information', { preHandler: read, schema: { tags: P, params: idParam, response: { 200: personalInformationDto } } }, async (req) => {
    await assertContact(req.params.id);
    const [row] = await db.select().from(personalInformation).where(eq(personalInformation.contactId, req.params.id)).limit(1);
    return row ?? emptyPi(req.params.id);
  });
  app.put('/contacts/:id/personal-information', { preHandler: write, schema: { tags: P, params: idParam, body: putPersonalInformationBody, response: { 200: personalInformationDto } } }, async (req) => {
    await assertContact(req.params.id);
    const values = { ...req.body, contactId: req.params.id, updatedBy: userId(req), updatedAt: new Date() };
    const [row] = await db.insert(personalInformation).values(values)
      .onConflictDoUpdate({ target: personalInformation.contactId, set: { ...req.body, updatedBy: userId(req), updatedAt: sql`now()` } }).returning();
    await audit(db, req, { action: 'contact.personal_information', entityType: 'contact', entityId: req.params.id, changes: { after: req.body } });
    return row!;
  });
};
export default contactSubRoutes;
