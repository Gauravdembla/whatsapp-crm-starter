import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { asc, eq } from 'drizzle-orm';
import { apiKeys } from '@aoe/db';
import { API_SCOPES } from '@aoe/shared';
import { okResponse } from '../auth/schemas.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { newId } from '../../lib/ids.js';
import { randomToken, sha256 } from '../../lib/crypto.js';
import { audit } from '../../lib/audit.js';

export const apiKeyDto = z.object({
  id: z.string().uuid(), name: z.string(), prefix: z.string(), scopes: z.array(z.string()), isActive: z.boolean(), rateLimitPerMin: z.number(),
  lastUsedAt: z.date().nullable(), expiresAt: z.date().nullable(), createdBy: z.string().uuid().nullable(), createdAt: z.date(), revokedAt: z.date().nullable(),
});
const scopes = z.array(z.enum(API_SCOPES)).min(1);
const createBody = z.object({ name: z.string().trim().min(1).max(100), scopes, expiresAt: z.coerce.date().nullable().optional(), rateLimitPerMin: z.number().int().min(1).max(100_000).optional() });
const patchBody = z.object({ name: z.string().trim().min(1).max(100).optional(), scopes: scopes.optional(), isActive: z.boolean().optional(), rateLimitPerMin: z.number().int().min(1).max(100_000).optional(), expiresAt: z.coerce.date().nullable().optional() });
const withKey = apiKeyDto.extend({ key: z.string() });
const idParam = z.object({ id: z.string().uuid() });

/** `aoe_live_` + 32 base64url chars; the first 16 chars are stored as a display prefix. */
export function generateApiKey(): { key: string; prefix: string; keyHash: Buffer } {
  const key = `aoe_live_${randomToken(24)}`;
  return { key, prefix: key.slice(0, 16), keyHash: sha256(key) };
}

type Row = typeof apiKeys.$inferSelect;
const toDto = ({ keyHash: _h, legacyId: _l, ...rest }: Row) => rest;

const apiKeyRoutes: FastifyPluginAsyncZod = async (app) => {
  const db = app.db; const T = ['api-keys']; const admin = app.requireUser(['admin']);

  const get = async (id: string): Promise<Row> => {
    const [k] = await db.select().from(apiKeys).where(eq(apiKeys.id, id)).limit(1);
    if (!k) throw notFound('API key'); return k;
  };

  app.get('/api-keys', { preHandler: admin, schema: { tags: T, response: { 200: z.array(apiKeyDto) } } }, async () =>
    (await db.select().from(apiKeys).orderBy(asc(apiKeys.createdAt))).map(toDto));

  app.post('/api-keys', { preHandler: admin, schema: { tags: T, body: createBody, response: { 201: withKey } } }, async (req, reply) => {
    if (req.body.expiresAt && req.body.expiresAt <= new Date()) throw badRequest('expiresAt must be in the future');
    const g = generateApiKey();
    const [k] = await db.insert(apiKeys).values({
      id: newId(), name: req.body.name, prefix: g.prefix, keyHash: g.keyHash, scopes: req.body.scopes, expiresAt: req.body.expiresAt ?? null,
      ...(req.body.rateLimitPerMin ? { rateLimitPerMin: req.body.rateLimitPerMin } : {}), createdBy: req.auth!.id,
    }).returning();
    await audit(db, req, { action: 'api_key.create', entityType: 'api_key', entityId: k!.id, changes: { after: { name: k!.name, prefix: k!.prefix, scopes: k!.scopes } } });
    reply.status(201); return { ...toDto(k!), key: g.key };
  });

  app.patch('/api-keys/:id', { preHandler: admin, schema: { tags: T, params: idParam, body: patchBody, response: { 200: apiKeyDto } } }, async (req) => {
    const cur = await get(req.params.id);
    if (cur.revokedAt) throw badRequest('API key is revoked');
    const [k] = await db.update(apiKeys).set(req.body).where(eq(apiKeys.id, cur.id)).returning();
    await audit(db, req, { action: 'api_key.update', entityType: 'api_key', entityId: cur.id, changes: { before: { name: cur.name, scopes: cur.scopes, isActive: cur.isActive }, after: req.body } });
    return toDto(k!);
  });

  app.post('/api-keys/:id/rotate', { preHandler: admin, schema: { tags: T, params: idParam, response: { 200: withKey } } }, async (req) => {
    const cur = await get(req.params.id);
    if (cur.revokedAt) throw badRequest('API key is revoked');
    const g = generateApiKey();
    const [k] = await db.update(apiKeys).set({ prefix: g.prefix, keyHash: g.keyHash, lastUsedAt: null }).where(eq(apiKeys.id, cur.id)).returning();
    await audit(db, req, { action: 'api_key.rotate', entityType: 'api_key', entityId: cur.id, changes: { before: { prefix: cur.prefix }, after: { prefix: g.prefix } } });
    return { ...toDto(k!), key: g.key };
  });

  app.delete('/api-keys/:id', { preHandler: admin, schema: { tags: T, params: idParam, response: { 200: okResponse } } }, async (req) => {
    const cur = await get(req.params.id);
    if (!cur.revokedAt) await db.update(apiKeys).set({ revokedAt: new Date(), isActive: false }).where(eq(apiKeys.id, cur.id));
    await audit(db, req, { action: 'api_key.revoke', entityType: 'api_key', entityId: cur.id, changes: { before: { prefix: cur.prefix } } });
    return { ok: true as const };
  });
};
export default apiKeyRoutes;
