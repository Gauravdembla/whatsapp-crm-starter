import fp from 'fastify-plugin';
import type { FastifyInstance, FastifyRequest, FastifyReply, preHandlerHookHandler } from 'fastify';
import { SignJWT, jwtVerify } from 'jose';
import { eq, and, isNull } from 'drizzle-orm';
import { apiKeys, users } from '@aoe/db';
import type { UserRole, ApiScope } from '@aoe/shared';
import { sha256 } from '../lib/crypto.js';
import { forbidden, unauthorized } from '../lib/errors.js';

export interface AuthUser { kind: 'user'; id: string; role: UserRole; email: string; sessionId?: string }
export interface AuthApiKey { kind: 'api_key'; id: string; name: string; scopes: string[]; rateLimitPerMin: number }
export type AuthContext = AuthUser | AuthApiKey;

declare module 'fastify' {
  interface FastifyRequest { auth: AuthContext | null }
  interface FastifyInstance {
    signAccessToken(u: { id: string; role: UserRole; sessionId: string }): Promise<string>;
    requireUser(roles?: readonly UserRole[]): preHandlerHookHandler;
    requireScope(scope: ApiScope, roles?: readonly UserRole[]): preHandlerHookHandler;
    requireAuth: preHandlerHookHandler;
  }
}

export default fp(async (app: FastifyInstance, opts: { jwtSecret: string; accessTtlSeconds: number }) => {
  const secret = new TextEncoder().encode(opts.jwtSecret);
  app.decorateRequest('auth', null);

  app.decorate('signAccessToken', async (u: { id: string; role: UserRole; sessionId: string }) =>
    new SignJWT({ role: u.role, sid: u.sessionId }).setProtectedHeader({ alg: 'HS256' }).setSubject(u.id)
      .setIssuedAt().setExpirationTime(`${opts.accessTtlSeconds}s`).sign(secret));

  app.addHook('onRequest', async (req: FastifyRequest) => {
    const authz = req.headers.authorization;
    const apiKeyHeader = (req.headers['x-api-key'] ?? req.headers['api-key']) as string | undefined;
    const bearer = authz?.startsWith('Bearer ') ? authz.slice(7).trim() : undefined;
    try {
      if (bearer && !bearer.startsWith('aoe_')) {
        const { payload } = await jwtVerify(bearer, secret, { algorithms: ['HS256'] });
        const [u] = await app.db.select({ id: users.id, role: users.role, email: users.email, isActive: users.isActive })
          .from(users).where(eq(users.id, payload.sub as string)).limit(1);
        if (u && u.isActive) req.auth = { kind: 'user', id: u.id, role: u.role, email: u.email, sessionId: payload['sid'] as string };
        return;
      }
      const rawKey = apiKeyHeader ?? (bearer?.startsWith('aoe_') ? bearer : undefined);
      if (rawKey) {
        const [k] = await app.db.select({ id: apiKeys.id, name: apiKeys.name, scopes: apiKeys.scopes, isActive: apiKeys.isActive, expiresAt: apiKeys.expiresAt, rateLimitPerMin: apiKeys.rateLimitPerMin })
          .from(apiKeys).where(and(eq(apiKeys.keyHash, sha256(rawKey)), isNull(apiKeys.revokedAt))).limit(1);
        if (k && k.isActive && (!k.expiresAt || k.expiresAt > new Date())) {
          req.auth = { kind: 'api_key', id: k.id, name: k.name, scopes: k.scopes, rateLimitPerMin: k.rateLimitPerMin };
          void app.db.update(apiKeys).set({ lastUsedAt: new Date() }).where(eq(apiKeys.id, k.id)).catch(() => {});
        }
      }
    } catch { /* invalid token → unauthenticated */ }
  });

  const requireUser = (roles?: readonly UserRole[]): preHandlerHookHandler => async (req: FastifyRequest, _reply: FastifyReply) => {
    if (!req.auth || req.auth.kind !== 'user') throw unauthorized();
    if (roles && !roles.includes(req.auth.role)) throw forbidden();
  };
  const requireScope = (scope: ApiScope, roles?: readonly UserRole[]): preHandlerHookHandler => async (req: FastifyRequest) => {
    if (!req.auth) throw unauthorized();
    if (req.auth.kind === 'user') { if (roles && !roles.includes(req.auth.role)) throw forbidden(); return; }
    if (!req.auth.scopes.includes('all') && !req.auth.scopes.includes(scope)) throw forbidden(`API key lacks scope ${scope}`);
  };
  app.decorate('requireUser', requireUser);
  app.decorate('requireScope', requireScope);
  app.decorate('requireAuth', async (req: FastifyRequest) => { if (!req.auth) throw unauthorized(); });
}, { name: 'auth', dependencies: ['db'] });
