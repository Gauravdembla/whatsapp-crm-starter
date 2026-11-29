import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { asc, eq } from 'drizzle-orm';
import { predefinedTemplates } from '@aoe/db';
import { conflict, notFound } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { newId } from '../../lib/ids.js';
import { okResponse } from '../auth/schemas.js';
import { createPredefinedTemplateBody, idParam, patchPredefinedTemplateBody, predefinedTemplateDto } from './schemas.js';

const DUPLICATE = '23505';
const isDuplicate = (e: unknown) => (e as { code?: string }).code === DUPLICATE;

const predefinedTemplateRoutes: FastifyPluginAsyncZod = async (app) => {
  const db = app.db;
  const T = ['predefined-templates'];
  const read = app.requireScope('campaigns:read', ['admin', 'manager', 'agent']);
  const write = app.requireScope('campaigns:write', ['admin', 'manager']);

  app.get('/predefined-templates', { preHandler: read, schema: { tags: T, response: { 200: z.array(predefinedTemplateDto) } } },
    async () => db.select().from(predefinedTemplates).orderBy(asc(predefinedTemplates.name)));

  app.get('/predefined-templates/:id', { preHandler: read, schema: { tags: T, params: idParam, response: { 200: predefinedTemplateDto } } }, async (req) => {
    const [row] = await db.select().from(predefinedTemplates).where(eq(predefinedTemplates.id, req.params.id)).limit(1);
    if (!row) throw notFound('Predefined template');
    return row;
  });

  app.post('/predefined-templates', { preHandler: write, schema: { tags: T, body: createPredefinedTemplateBody, response: { 201: predefinedTemplateDto } } }, async (req, reply) => {
    const actor = req.auth?.kind === 'user' ? req.auth.id : null;
    try {
      const [row] = await db.insert(predefinedTemplates)
        .values({ id: newId(), name: req.body.name.trim(), description: req.body.description ?? null, values: req.body.values, createdBy: actor })
        .returning();
      await audit(db, req, { action: 'predefined_template.create', entityType: 'predefined_template', entityId: row!.id, changes: { after: { name: row!.name } } });
      reply.status(201);
      return row!;
    } catch (e) {
      if (isDuplicate(e)) throw conflict('predefined_template_exists', 'A predefined template with this name already exists');
      throw e;
    }
  });

  app.patch('/predefined-templates/:id', { preHandler: write, schema: { tags: T, params: idParam, body: patchPredefinedTemplateBody, response: { 200: predefinedTemplateDto } } }, async (req) => {
    const patch = {
      ...(req.body.name !== undefined ? { name: req.body.name.trim() } : {}),
      ...(req.body.description !== undefined ? { description: req.body.description } : {}),
      ...(req.body.values !== undefined ? { values: req.body.values } : {}),
    };
    try {
      const [row] = await db.update(predefinedTemplates).set(patch).where(eq(predefinedTemplates.id, req.params.id)).returning();
      if (!row) throw notFound('Predefined template');
      await audit(db, req, { action: 'predefined_template.update', entityType: 'predefined_template', entityId: row.id, changes: { after: patch } });
      return row;
    } catch (e) {
      if (isDuplicate(e)) throw conflict('predefined_template_exists', 'A predefined template with this name already exists');
      throw e;
    }
  });

  app.delete('/predefined-templates/:id', { preHandler: write, schema: { tags: T, params: idParam, response: { 200: okResponse } } }, async (req) => {
    const [row] = await db.delete(predefinedTemplates).where(eq(predefinedTemplates.id, req.params.id)).returning({ id: predefinedTemplates.id });
    if (!row) throw notFound('Predefined template');
    await audit(db, req, { action: 'predefined_template.delete', entityType: 'predefined_template', entityId: row.id });
    return { ok: true as const };
  });
};
export default predefinedTemplateRoutes;
