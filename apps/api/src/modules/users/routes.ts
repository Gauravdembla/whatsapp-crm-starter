import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { and, asc, eq, ne, sql } from 'drizzle-orm';
import { users, sessions } from '@aoe/db';
import { USER_ROLES } from '@aoe/shared';
import { userDto, okResponse } from '../auth/schemas.js';
import { toUserDto, authService } from '../auth/service.js';
import { hashPassword, randomToken } from '../../lib/crypto.js';
import { newId } from '../../lib/ids.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { toE164 } from '@aoe/normaliser';

const createBody = z.object({
  email: z.string().email(), firstName: z.string().min(1).max(100), lastName: z.string().max(100).optional(),
  phone: z.string().optional(), role: z.enum(USER_ROLES).default('agent'), password: z.string().min(8).max(200).optional(),
});
const patchBody = z.object({
  firstName: z.string().min(1).max(100).optional(), lastName: z.string().max(100).nullable().optional(), phone: z.string().nullable().optional(),
  role: z.enum(USER_ROLES).optional(), isActive: z.boolean().optional(),
});
const idParam = z.object({ id: z.string().uuid() });

const userRoutes: FastifyPluginAsyncZod = async (app) => {
  const db = app.db; const T = ['users']; const admin = app.requireUser(['admin']);
  const auth = authService(app);

  app.get('/users', { preHandler: app.requireUser(['admin', 'manager']), schema: { tags: T, response: { 200: z.array(userDto) } } }, async () =>
    (await db.select().from(users).orderBy(asc(users.createdAt))).map(toUserDto));

  app.post('/users', { preHandler: admin, schema: { tags: T, body: createBody, response: { 201: userDto.extend({ temporaryPassword: z.string().optional() }) } } }, async (req, reply) => {
    const email = req.body.email.toLowerCase().trim();
    const [exists] = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
    if (exists) throw conflict('user_exists', 'A user with this email already exists');
    const temp = req.body.password ?? randomToken(9);
    const [u] = await db.insert(users).values({
      id: newId(), email, firstName: req.body.firstName, lastName: req.body.lastName ?? null,
      phoneE164: req.body.phone ? toE164(req.body.phone) : null, role: req.body.role, passwordHash: await hashPassword(temp),
    }).returning();
    await audit(db, req, { action: 'user.create', entityType: 'user', entityId: u!.id, changes: { after: { email, role: req.body.role } } });
    await auth.forgotPassword(email).catch(() => {});
    reply.status(201);
    return { ...toUserDto(u!), ...(req.body.password ? {} : { temporaryPassword: temp }) };
  });

  app.patch('/users/:id', { preHandler: admin, schema: { tags: T, params: idParam, body: patchBody, response: { 200: userDto } } }, async (req) => {
    const [cur] = await db.select().from(users).where(eq(users.id, req.params.id)).limit(1);
    if (!cur) throw notFound('User');
    const demoting = (req.body.role && req.body.role !== 'admin') || req.body.isActive === false;
    if (cur.role === 'admin' && demoting) {
      const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(users).where(and(eq(users.role, 'admin'), eq(users.isActive, true), ne(users.id, cur.id)));
      if (!row?.n) throw badRequest('Cannot remove the last active admin');
    }
    if (req.auth!.id === cur.id && demoting) throw badRequest('You cannot demote or deactivate yourself');
    const [u] = await db.update(users).set({
      ...(req.body.firstName !== undefined ? { firstName: req.body.firstName } : {}),
      ...(req.body.lastName !== undefined ? { lastName: req.body.lastName } : {}),
      ...(req.body.phone !== undefined ? { phoneE164: req.body.phone ? toE164(req.body.phone) : null } : {}),
      ...(req.body.role !== undefined ? { role: req.body.role } : {}),
      ...(req.body.isActive !== undefined ? { isActive: req.body.isActive } : {}),
    }).where(eq(users.id, cur.id)).returning();
    if (req.body.isActive === false) await db.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.userId, cur.id));
    await audit(db, req, { action: 'user.update', entityType: 'user', entityId: cur.id, changes: { before: { role: cur.role, isActive: cur.isActive }, after: req.body } });
    return toUserDto(u!);
  });

  // Deactivating keeps the person and their history; deleting removes the account outright.
  // Work they created (contacts, campaigns, notes) survives, its `created_by` simply becomes null.
  app.delete('/users/:id', { preHandler: admin, schema: { tags: T, params: idParam, querystring: z.object({ mode: z.enum(['deactivate', 'delete']).default('deactivate') }), response: { 200: okResponse } } }, async (req) => {
    const [cur] = await db.select().from(users).where(eq(users.id, req.params.id)).limit(1);
    if (!cur) throw notFound('User');
    if (cur.id === req.auth!.id) throw badRequest(req.query.mode === 'delete' ? 'You cannot delete your own account' : 'You cannot deactivate yourself');
    if (cur.role === 'admin') {
      const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(users).where(and(eq(users.role, 'admin'), eq(users.isActive, true), ne(users.id, cur.id)));
      if (!row?.n) throw badRequest(`Cannot ${req.query.mode === 'delete' ? 'delete' : 'deactivate'} the last active admin`);
    }
    if (req.query.mode === 'delete') {
      await db.delete(users).where(eq(users.id, cur.id));
      await audit(db, req, { action: 'user.delete', entityType: 'user', entityId: cur.id, changes: { before: { email: cur.email, role: cur.role } } });
      return { ok: true as const };
    }
    await db.update(users).set({ isActive: false }).where(eq(users.id, cur.id));
    await db.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.userId, cur.id));
    await audit(db, req, { action: 'user.deactivate', entityType: 'user', entityId: cur.id });
    return { ok: true as const };
  });

  app.post('/users/:id/reset-password', { preHandler: admin, schema: { tags: T, params: idParam, response: { 202: okResponse } } }, async (req, reply) => {
    const [cur] = await db.select().from(users).where(eq(users.id, req.params.id)).limit(1);
    if (!cur) throw notFound('User');
    await auth.forgotPassword(cur.email);
    reply.status(202); return { ok: true as const };
  });
};
export default userRoutes;
