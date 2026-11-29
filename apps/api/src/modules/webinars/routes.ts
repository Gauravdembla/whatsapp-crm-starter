import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { and, asc, desc, eq, ne } from 'drizzle-orm';
import { webinars, webinarTagRules } from '@aoe/db';
import { okResponse } from '../auth/schemas.js';
import { conflict, notFound } from '../../lib/errors.js';
import { newId } from '../../lib/ids.js';
import { audit } from '../../lib/audit.js';
import { buildWebinarTag, formatTagPrefix, DEFAULT_TZ } from '../../lib/webinar-format.js';
import { webinarService, toPublicWebinarDto, toWebinarDto } from './service.js';
import {
  webinarDto, publicWebinarDto, createWebinarBody, patchWebinarBody, listWebinarsQuery, currentWebinarQuery,
  tagRuleDto, createTagRuleBody, patchTagRuleBody, previewTagBody, previewTagResponse,
} from './schemas.js';

const idParam = z.object({ id: z.string().uuid() });

const webinarRoutes: FastifyPluginAsyncZod = async (app) => {
  const db = app.db; const T = ['webinars'];
  const svc = webinarService(app);
  const read = app.requireUser(); const write = app.requireUser(['admin', 'manager']);

  app.get('/webinars', { preHandler: read, schema: { tags: T, querystring: listWebinarsQuery, response: { 200: z.array(webinarDto) } } }, async (req) => {
    const rows = await db.select().from(webinars)
      .where(and(req.query.role ? eq(webinars.role, req.query.role) : undefined, req.query.programCode ? eq(webinars.programCode, req.query.programCode) : undefined))
      .orderBy(req.query.role === 'past' ? desc(webinars.startsAt) : asc(webinars.startsAt), asc(webinars.createdAt));
    return rows.map(toWebinarDto);
  });

  app.get('/webinars/current', { preHandler: app.requireScope('webinars:read'), schema: { tags: [...T, 'public'], querystring: currentWebinarQuery, response: { 200: publicWebinarDto } } }, async (req) => {
    const [w] = await db.select().from(webinars).where(and(eq(webinars.programCode, req.query.programCode), eq(webinars.role, 'current'))).limit(1);
    if (!w) throw notFound('Current webinar');
    return toPublicWebinarDto(w, await svc.successorWebinarId(w));
  });

  app.get('/webinars/:id', { preHandler: read, schema: { tags: T, params: idParam, response: { 200: webinarDto } } }, async (req) => toWebinarDto(await svc.get(req.params.id)));

  app.post('/webinars', { preHandler: write, schema: { tags: T, body: createWebinarBody, response: { 201: webinarDto } } }, async (req, reply) => {
    reply.status(201); return toWebinarDto(await svc.create(req.body, req));
  });
  app.patch('/webinars/:id', { preHandler: write, schema: { tags: T, params: idParam, body: patchWebinarBody, response: { 200: webinarDto } } }, async (req) =>
    toWebinarDto(await svc.update(req.params.id, req.body, req)));
  app.delete('/webinars/:id', { preHandler: write, schema: { tags: T, params: idParam, response: { 200: webinarDto } } }, async (req) =>
    toWebinarDto(await svc.retire(req.params.id, req)));
  app.post('/webinars/:id/promote', { preHandler: write, schema: { tags: T, params: idParam, response: { 200: webinarDto } } }, async (req) =>
    toWebinarDto(await svc.promote(req.params.id, req)));
  app.post('/webinars/:id/trigger-webhook', { preHandler: write, schema: { tags: T, params: idParam, response: { 202: z.object({ eventId: z.string().uuid() }) } } }, async (req, reply) => {
    const w = await svc.get(req.params.id);
    const eventId = await svc.emitCurrentChanged(db, w, req.auth);
    await audit(db, req, { action: 'webinar.trigger_webhook', entityType: 'webinar', entityId: w.id, changes: { eventId } });
    reply.status(202); return { eventId };
  });

  const R = ['webinar-tag-rules'];
  app.get('/webinar-tag-rules', { preHandler: read, schema: { tags: R, response: { 200: z.array(tagRuleDto) } } }, async () =>
    db.select().from(webinarTagRules).orderBy(desc(webinarTagRules.isDefault), asc(webinarTagRules.createdAt)));

  app.post('/webinar-tag-rules', { preHandler: write, schema: { tags: R, body: createTagRuleBody, response: { 201: tagRuleDto } } }, async (req, reply) => {
    const id = newId();
    if (req.body.isDefault) await db.update(webinarTagRules).set({ isDefault: false }).where(eq(webinarTagRules.isDefault, true));
    const [r] = await db.insert(webinarTagRules).values({ id, ...req.body }).returning();
    await audit(db, req, { action: 'webinar_tag_rule.create', entityType: 'webinar_tag_rule', entityId: id, changes: { after: req.body } });
    reply.status(201); return r!;
  });

  app.patch('/webinar-tag-rules/:id', { preHandler: write, schema: { tags: R, params: idParam, body: patchTagRuleBody, response: { 200: tagRuleDto } } }, async (req) => {
    if (req.body.isDefault) await db.update(webinarTagRules).set({ isDefault: false }).where(and(eq(webinarTagRules.isDefault, true), ne(webinarTagRules.id, req.params.id)));
    const [r] = await db.update(webinarTagRules).set({ ...req.body, updatedAt: new Date() }).where(eq(webinarTagRules.id, req.params.id)).returning();
    if (!r) throw notFound('Tag rule');
    await audit(db, req, { action: 'webinar_tag_rule.update', entityType: 'webinar_tag_rule', entityId: r.id, changes: { after: req.body } });
    return r;
  });

  app.delete('/webinar-tag-rules/:id', { preHandler: write, schema: { tags: R, params: idParam, response: { 200: okResponse } } }, async (req) => {
    const [used] = await db.select({ id: webinars.id }).from(webinars).where(and(eq(webinars.tagRuleId, req.params.id), ne(webinars.role, 'past'))).limit(1);
    if (used) throw conflict('rule_in_use', 'Tag rule is used by a current or future webinar');
    await db.update(webinars).set({ tagRuleId: null }).where(eq(webinars.tagRuleId, req.params.id));
    const [r] = await db.delete(webinarTagRules).where(eq(webinarTagRules.id, req.params.id)).returning({ id: webinarTagRules.id });
    if (!r) throw notFound('Tag rule');
    await audit(db, req, { action: 'webinar_tag_rule.delete', entityType: 'webinar_tag_rule', entityId: r.id });
    return { ok: true as const };
  });

  app.post('/webinar-tag-rules/preview', { preHandler: read, schema: { tags: R, body: previewTagBody, response: { 200: previewTagResponse } } }, async (req) => {
    const tz = req.body.tz ?? DEFAULT_TZ;
    return { tag: buildWebinarTag(req.body.rule, req.body.startsAt, tz), prefix: formatTagPrefix(req.body.rule.prefixFormat, req.body.startsAt, tz) };
  });
};
export default webinarRoutes;
