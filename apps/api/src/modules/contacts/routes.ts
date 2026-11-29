import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { okResponse } from '../auth/schemas.js';
import { contactsService } from './service.js';
import {
  contactDetailDto, createContactBody, createContactQuery, listContactsQuery, lookupQuery, mergeResultDto, pagedContacts, pagedContactsPartial,
  patchContactBody, patchContactQuery, queryContactsBody, setTagsBody, tagsResponse,
} from './schemas.js';
import contactSubRoutes from './sub-routes.js';
import { contactMergeService } from './merge.js';
import campaignUsageRoutes from './campaign-usage.js';

const idParam = z.object({ id: z.string().uuid() });

const contactRoutes: FastifyPluginAsyncZod = async (app) => {
  const svc = contactsService(app);
  const merges = contactMergeService(app);
  const T = ['contacts'];
  const read = app.requireScope('contacts:read');
  const write = app.requireScope('contacts:write');
  const del = app.requireUser(['admin', 'manager']);

  app.get('/contacts', { preHandler: read, schema: { tags: T, querystring: listContactsQuery, response: { 200: pagedContacts } } }, async (req) => svc.list(req.query, req));

  app.post('/contacts/query', { preHandler: read, schema: { tags: T, body: queryContactsBody, response: { 200: pagedContactsPartial } } }, async (req) => svc.query(req.body, req));

  app.get('/contacts/lookup', { preHandler: read, schema: { tags: T, querystring: lookupQuery, response: { 200: contactDetailDto } } }, async (req) => svc.lookup(req.query, req));

  app.post('/contacts', { preHandler: write, schema: { tags: T, querystring: createContactQuery, body: createContactBody, response: { 200: contactDetailDto, 201: contactDetailDto } } }, async (req, reply) => {
    const r = await svc.create(req.body, req.query, req);
    reply.status(r.created ? 201 : 200);
    return r.contact;
  });

  app.get('/contacts/:id', { preHandler: read, schema: { tags: T, params: idParam, response: { 200: contactDetailDto } } }, async (req) => svc.get(req.params.id, req));

  app.patch('/contacts/:id', { preHandler: write, schema: { tags: T, params: idParam, querystring: patchContactQuery, body: patchContactBody, response: { 200: contactDetailDto } } },
    async (req) => svc.patch(req.params.id, req.body, req.query, req));

  app.delete('/contacts/:id', { preHandler: del, schema: { tags: T, params: idParam, response: { 200: okResponse } } }, async (req) => {
    await svc.remove(req.params.id, req);
    return { ok: true as const };
  });

  app.post('/contacts/:id/merge', {
    preHandler: del,
    schema: {
      tags: T, summary: 'Fold a duplicate into this contact',
      description: 'The contact in the path survives and everything the duplicate carries — payments, send history, replies, tags, notes — moves onto it. Details come from whichever record is further along the lifecycle, so a customer beats a lead whichever one survives; where that record has nothing, the other value is kept. The duplicate is soft-deleted and remembers what it was merged into, and a discarded phone or email stays on the survivor as `merged_phone` / `merged_email`.',
      params: idParam, body: z.object({ duplicateId: z.string().uuid() }), response: { 200: mergeResultDto },
    },
  }, async (req) => merges.merge(req.params.id, req.body.duplicateId, req));

  app.post('/contacts/:id/restore', { preHandler: del, schema: { tags: T, params: idParam, response: { 200: contactDetailDto } } }, async (req) => svc.restore(req.params.id, req));

  app.put('/contacts/:id/tags', { preHandler: write, schema: { tags: T, params: idParam, body: setTagsBody, response: { 200: tagsResponse } } },
    async (req) => ({ tags: await svc.setTags(req.params.id, req.body.tags, 'replace', req) }));
  app.post('/contacts/:id/tags', { preHandler: write, schema: { tags: T, params: idParam, body: setTagsBody, response: { 200: tagsResponse } } },
    async (req) => ({ tags: await svc.setTags(req.params.id, req.body.tags, 'add', req) }));
  app.delete('/contacts/:id/tags/:tagId', { preHandler: write, schema: { tags: T, params: idParam.extend({ tagId: z.string().uuid() }), response: { 200: tagsResponse } } },
    async (req) => ({ tags: await svc.removeTag(req.params.id, req.params.tagId, req) }));

  await app.register(contactSubRoutes);
  await app.register(campaignUsageRoutes);
};
export default contactRoutes;
