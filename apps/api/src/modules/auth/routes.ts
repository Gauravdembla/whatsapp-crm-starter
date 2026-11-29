import type { FastifyReply } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { authService, REFRESH_COOKIE } from './service.js';
import { loginBody, loginResponse, forgotBody, resetBody, changePasswordBody, userDto, sessionDto, okResponse } from './schemas.js';

const authRoutes: FastifyPluginAsyncZod = async (app) => {
  const svc = authService(app);
  const setRefresh = (reply: FastifyReply, token: string) => reply.setCookie(REFRESH_COOKIE, token, {
    httpOnly: true, sameSite: 'lax', secure: app.config.NODE_ENV === 'production', path: '/v1/auth', maxAge: app.config.SESSION_TTL_DAYS * 86_400,
  });
  const clearRefresh = (reply: FastifyReply) => reply.clearCookie(REFRESH_COOKIE, { path: '/v1/auth' });
  const T = ['auth'];

  app.post('/auth/login', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } }, schema: { tags: T, security: [], body: loginBody, response: { 200: loginResponse } } }, async (req, reply) => {
    const r = await svc.login(req.body.email, req.body.password, req);
    setRefresh(reply, r.refreshToken);
    return { accessToken: r.accessToken, expiresIn: app.config.ACCESS_TOKEN_TTL_SECONDS, user: r.user };
  });

  app.post('/auth/refresh', { schema: { tags: T, security: [], response: { 200: loginResponse } } }, async (req, reply) => {
    try {
      const r = await svc.refresh(req.cookies[REFRESH_COOKIE], req);
      setRefresh(reply, r.refreshToken);
      return { accessToken: r.accessToken, expiresIn: app.config.ACCESS_TOKEN_TTL_SECONDS, user: r.user };
    } catch (e) { clearRefresh(reply); throw e; }
  });

  app.post('/auth/logout', { schema: { tags: T, security: [], response: { 200: okResponse } } }, async (req, reply) => {
    await svc.logout(req.cookies[REFRESH_COOKIE]); clearRefresh(reply); return { ok: true as const };
  });

  app.post('/auth/logout-all', { preHandler: app.requireUser(), schema: { tags: T, response: { 200: okResponse } } }, async (req, reply) => {
    await svc.logoutAll(req.auth!.id); clearRefresh(reply); return { ok: true as const };
  });

  app.post('/auth/forgot-password', { config: { rateLimit: { max: 5, timeWindow: '10 minutes' } }, schema: { tags: T, security: [], body: forgotBody, response: { 202: okResponse.extend({ token: z.string().optional() }) } } }, async (req, reply) => {
    const token = await svc.forgotPassword(req.body.email);
    reply.status(202);
    return { ok: true as const, ...(token ? { token } : {}) };
  });

  app.post('/auth/reset-password', { schema: { tags: T, security: [], body: resetBody, response: { 200: okResponse } } }, async (req) => {
    await svc.resetPassword(req.body.token, req.body.password, req); return { ok: true as const };
  });

  app.get('/auth/me', { preHandler: app.requireUser(), schema: { tags: T, response: { 200: userDto } } }, async (req) => svc.me(req.auth!.id));

  app.put('/auth/me/password', { preHandler: app.requireUser(), schema: { tags: T, body: changePasswordBody, response: { 200: okResponse } } }, async (req, reply) => {
    await svc.changePassword(req.auth!.id, req.body.currentPassword, req.body.newPassword, req); clearRefresh(reply); return { ok: true as const };
  });

  app.get('/auth/sessions', { preHandler: app.requireUser(), schema: { tags: T, response: { 200: z.array(sessionDto) } } }, async (req) => {
    const a = req.auth!; return svc.listSessions(a.id, a.kind === 'user' ? a.sessionId : undefined);
  });
  app.delete('/auth/sessions/:id', { preHandler: app.requireUser(), schema: { tags: T, params: z.object({ id: z.string().uuid() }), response: { 200: okResponse } } }, async (req) => {
    await svc.revokeSession(req.auth!.id, req.params.id); return { ok: true as const };
  });
};
export default authRoutes;
