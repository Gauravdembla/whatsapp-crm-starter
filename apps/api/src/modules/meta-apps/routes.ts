import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { asc, eq, sql } from 'drizzle-orm';
import { metaApps, whatsappConnections } from '@aoe/db';
import { newId } from '../../lib/ids.js';
import { randomToken } from '../../lib/crypto.js';
import { conflict, notFound } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { okResponse } from '../auth/schemas.js';

const dto = z.object({
  id: z.string().uuid(), slug: z.string(), name: z.string(), appId: z.string().nullable(), hasSecret: z.boolean(), verifyToken: z.string(),
  webhookUrl: z.string(), createdAt: z.date(), updatedAt: z.date(),
});
const slug = z.string().regex(/^[a-z0-9](?:[a-z0-9-]{1,48}[a-z0-9])?$/, 'lowercase letters, digits and dashes');
const createBody = z.object({ slug, name: z.string().min(1).max(100), appId: z.string().nullable().optional(), appSecret: z.string().min(8).nullable().optional(), verifyToken: z.string().min(8).optional() });
const patchBody = createBody.partial();
const idParam = z.object({ id: z.string().uuid() });

/** Meta app registrations (webhook verify token + app secret used to validate X-Hub-Signature-256). */
const metaAppRoutes: FastifyPluginAsyncZod = async (app) => {
  const db = app.db; const T = ['meta-apps']; const admin = app.requireUser(['admin']);
  const toDto = (m: typeof metaApps.$inferSelect) => ({
    id: m.id, slug: m.slug, name: m.name, appId: m.appId, hasSecret: !!m.appSecretEnc, verifyToken: m.verifyToken,
    webhookUrl: `${app.config.PUBLIC_API_URL.replace(/\/+$/, '')}/v1/webhooks/meta/${m.slug}`, createdAt: m.createdAt, updatedAt: m.updatedAt,
  });

  app.get('/meta-apps', { preHandler: admin, schema: { tags: T, response: { 200: z.array(dto) } } }, async () => (await db.select().from(metaApps).orderBy(asc(metaApps.name))).map(toDto));

  app.post('/meta-apps', { preHandler: admin, schema: { tags: T, body: createBody, response: { 201: dto } } }, async (req, reply) => {
    const [dupe] = await db.select({ id: metaApps.id }).from(metaApps).where(eq(metaApps.slug, req.body.slug)).limit(1);
    if (dupe) throw conflict('meta_app_exists', 'A Meta app with this slug already exists');
    const [m] = await db.insert(metaApps).values({
      id: newId(), slug: req.body.slug, name: req.body.name, appId: req.body.appId ?? null,
      appSecretEnc: req.body.appSecret ? app.cipher.encrypt(req.body.appSecret) : null, verifyToken: req.body.verifyToken ?? randomToken(24),
    }).returning();
    await audit(db, req, { action: 'meta_app.create', entityType: 'meta_app', entityId: m!.id, changes: { after: { slug: m!.slug, name: m!.name } } });
    reply.status(201); return toDto(m!);
  });

  app.patch('/meta-apps/:id', { preHandler: admin, schema: { tags: T, params: idParam, body: patchBody, response: { 200: dto } } }, async (req) => {
    const [cur] = await db.select().from(metaApps).where(eq(metaApps.id, req.params.id)).limit(1);
    if (!cur) throw notFound('Meta app');
    const { appSecret, ...rest } = req.body;
    const [m] = await db.update(metaApps).set({ ...rest, ...(appSecret !== undefined ? { appSecretEnc: appSecret ? app.cipher.encrypt(appSecret) : null } : {}) }).where(eq(metaApps.id, cur.id)).returning();
    await audit(db, req, { action: 'meta_app.update', entityType: 'meta_app', entityId: cur.id, changes: { after: { ...rest, secretChanged: appSecret !== undefined } } });
    return toDto(m!);
  });

  app.delete('/meta-apps/:id', { preHandler: admin, schema: { tags: T, params: idParam, response: { 200: okResponse } } }, async (req) => {
    const [cur] = await db.select().from(metaApps).where(eq(metaApps.id, req.params.id)).limit(1);
    if (!cur) throw notFound('Meta app');
    const [used] = await db.select({ n: sql<number>`count(*)::int` }).from(whatsappConnections).where(eq(whatsappConnections.metaAppId, cur.id));
    if (used?.n) throw conflict('meta_app_in_use', `${used.n} connection(s) reference this app`);
    await db.delete(metaApps).where(eq(metaApps.id, cur.id));
    await audit(db, req, { action: 'meta_app.delete', entityType: 'meta_app', entityId: cur.id });
    return { ok: true as const };
  });
};
export default metaAppRoutes;
