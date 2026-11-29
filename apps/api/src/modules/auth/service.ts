import { and, eq, gt, isNull } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { users, sessions, passwordResetTokens } from '@aoe/db';
import { hashPassword, verifyPassword, randomToken, sha256 } from '../../lib/crypto.js';
import { newId } from '../../lib/ids.js';
import { AppError, unauthorized, notFound, badRequest } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import type { UserDto } from './schemas.js';

export const REFRESH_COOKIE = 'aoe_refresh';

export function toUserDto(u: typeof users.$inferSelect): UserDto {
  return { id: u.id, email: u.email, firstName: u.firstName, lastName: u.lastName, phoneE164: u.phoneE164, role: u.role, isActive: u.isActive, lastLoginAt: u.lastLoginAt, createdAt: u.createdAt };
}

export function authService(app: FastifyInstance) {
  const db = app.db;
  const ttlMs = () => app.config.SESSION_TTL_DAYS * 86_400_000;

  async function createSession(userId: string, req: FastifyRequest, familyId = newId()) {
    const token = randomToken(32);
    const id = newId();
    await db.insert(sessions).values({
      id, userId, refreshTokenHash: sha256(token), familyId, userAgent: req.headers['user-agent']?.slice(0, 300) ?? null,
      ip: req.ip, expiresAt: new Date(Date.now() + ttlMs()),
    });
    return { id, token, familyId };
  }

  return {
    async login(email: string, password: string, req: FastifyRequest) {
      const [u] = await db.select().from(users).where(eq(users.email, email.toLowerCase().trim())).limit(1);
      const generic = () => new AppError(401, 'invalid_credentials', 'Invalid email or password');
      if (!u) { await verifyPassword('$argon2id$v=19$m=19456,t=2,p=1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', password).catch(() => {}); throw generic(); }
      const v = await verifyPassword(u.passwordHash, password);
      if (!v.ok) throw generic();
      if (!u.isActive) throw new AppError(403, 'account_disabled', 'Your account is disabled');
      if (v.needsRehash) await db.update(users).set({ passwordHash: await hashPassword(password) }).where(eq(users.id, u.id));
      await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, u.id));
      const s = await createSession(u.id, req);
      const accessToken = await app.signAccessToken({ id: u.id, role: u.role, sessionId: s.id });
      await audit(db, req, { action: 'auth.login', entityType: 'user', entityId: u.id });
      return { accessToken, refreshToken: s.token, user: toUserDto(u) };
    },

    /** Rotates the refresh token. Reuse of an already-rotated token revokes the whole family. */
    async refresh(rawToken: string | undefined, req: FastifyRequest) {
      if (!rawToken) throw unauthorized('Missing refresh token');
      const [s] = await db.select().from(sessions).where(eq(sessions.refreshTokenHash, sha256(rawToken))).limit(1);
      if (!s) throw unauthorized('Invalid refresh token');
      if (s.revokedAt) {
        await db.update(sessions).set({ revokedAt: new Date() }).where(and(eq(sessions.familyId, s.familyId), isNull(sessions.revokedAt)));
        throw unauthorized('Refresh token reuse detected; please sign in again');
      }
      if (s.expiresAt < new Date()) throw unauthorized('Session expired');
      const [u] = await db.select().from(users).where(eq(users.id, s.userId)).limit(1);
      if (!u || !u.isActive) throw unauthorized('Account unavailable');
      const next = await createSession(u.id, req, s.familyId);
      await db.update(sessions).set({ revokedAt: new Date(), replacedBy: next.id, lastUsedAt: new Date() }).where(eq(sessions.id, s.id));
      const accessToken = await app.signAccessToken({ id: u.id, role: u.role, sessionId: next.id });
      return { accessToken, refreshToken: next.token, user: toUserDto(u) };
    },

    async logout(rawToken: string | undefined) {
      if (!rawToken) return;
      await db.update(sessions).set({ revokedAt: new Date() }).where(and(eq(sessions.refreshTokenHash, sha256(rawToken)), isNull(sessions.revokedAt)));
    },
    async logoutAll(userId: string) {
      await db.update(sessions).set({ revokedAt: new Date() }).where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));
    },
    async listSessions(userId: string, currentSessionId?: string) {
      const rows = await db.select().from(sessions).where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt), gt(sessions.expiresAt, new Date())));
      return rows.map(s => ({ id: s.id, userAgent: s.userAgent, ip: s.ip, createdAt: s.createdAt, lastUsedAt: s.lastUsedAt, current: s.id === currentSessionId }));
    },
    async revokeSession(userId: string, id: string) {
      const r = await db.update(sessions).set({ revokedAt: new Date() }).where(and(eq(sessions.id, id), eq(sessions.userId, userId))).returning({ id: sessions.id });
      if (!r.length) throw notFound('Session');
    },

    async me(userId: string) {
      const [u] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
      if (!u) throw notFound('User');
      return toUserDto(u);
    },

    async changePassword(userId: string, currentPassword: string, newPassword: string, req: FastifyRequest) {
      const [u] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
      if (!u) throw notFound('User');
      if (!(await verifyPassword(u.passwordHash, currentPassword)).ok) throw badRequest('Current password is incorrect');
      await db.update(users).set({ passwordHash: await hashPassword(newPassword), passwordChangedAt: new Date() }).where(eq(users.id, userId));
      await db.update(sessions).set({ revokedAt: new Date() }).where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));
      await audit(db, req, { action: 'auth.password_changed', entityType: 'user', entityId: userId });
    },

    /** Always resolves (no user enumeration). Returns the token only in test env for assertions. */
    async forgotPassword(email: string): Promise<string | undefined> {
      const [u] = await db.select().from(users).where(eq(users.email, email.toLowerCase().trim())).limit(1);
      if (!u || !u.isActive) return undefined;
      const token = randomToken(32);
      await db.insert(passwordResetTokens).values({ tokenHash: sha256(token), userId: u.id, expiresAt: new Date(Date.now() + 30 * 60_000) });
      const link = `${app.config.PUBLIC_WEB_URL}/reset-password?token=${token}`;
      await app.mailer.send({ to: u.email, subject: 'Reset your WhatsApp Campaign CRM password', text: `Reset your password (valid 30 minutes): ${link}` });
      return app.config.NODE_ENV === 'test' ? token : undefined;
    },

    async resetPassword(token: string, password: string, req: FastifyRequest) {
      const [t] = await db.select().from(passwordResetTokens).where(eq(passwordResetTokens.tokenHash, sha256(token))).limit(1);
      if (!t || t.usedAt || t.expiresAt < new Date()) throw badRequest('Reset link is invalid or expired');
      await db.transaction(async (tx) => {
        await tx.update(users).set({ passwordHash: await hashPassword(password), passwordChangedAt: new Date() }).where(eq(users.id, t.userId));
        await tx.update(passwordResetTokens).set({ usedAt: new Date() }).where(eq(passwordResetTokens.tokenHash, t.tokenHash));
        await tx.update(sessions).set({ revokedAt: new Date() }).where(and(eq(sessions.userId, t.userId), isNull(sessions.revokedAt)));
        await audit(tx, req, { action: 'auth.password_reset', entityType: 'user', entityId: t.userId });
      });
    },
  };
}
