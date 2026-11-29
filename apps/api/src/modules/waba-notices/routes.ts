import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { eq } from 'drizzle-orm';
import { integrationSettings } from '@aoe/db';
import { audit } from '../../lib/audit.js';
import { randomToken, safeEqual, sha256 } from '../../lib/crypto.js';
import { AppError } from '../../lib/errors.js';
import { activeNoticeCount, applyNotices, clearNotice, listNotices } from './service.js';
import { applyBody, applyResult, clearResult, noticesDto, tokenDto } from './schemas.js';

const T = ['waba-notices'];
export const NOTICE_WEBHOOK_KEY = 'meta_notice_webhook';

const wabaNoticeRoutes: FastifyPluginAsyncZod = async (app) => {
  const tokenHash = async (): Promise<string | null> => {
    const [r] = await app.db.select({ config: integrationSettings.config }).from(integrationSettings).where(eq(integrationSettings.key, NOTICE_WEBHOOK_KEY)).limit(1);
    return ((r?.config as { tokenHash?: string } | undefined)?.tokenHash) ?? null;
  };
  const webhookUrl = () => `${app.config.PUBLIC_API_URL ?? ''}/v1/webhooks/meta-notice`;

  app.get('/waba-notices', { preHandler: app.requireUser(['admin', 'manager']), schema: { tags: T, summary: 'The do-not-use zone: every Meta notice and the numbers it blocked', response: { 200: noticesDto } } }, async () => ({
    data: await listNotices(app), active: await activeNoticeCount(app), webhook: { configured: (await tokenHash()) !== null, url: webhookUrl() },
  }));

  app.post('/waba-notices/apply', { preHandler: app.requireUser(['admin', 'manager']), schema: { tags: T, summary: 'Paste a Meta "violating policy" email: the named number and every number sharing its WABA are never suggested again', body: applyBody, response: { 201: applyResult } } }, async (req, reply) => {
    const r = await applyNotices(app, { text: req.body.text, subject: req.body.subject ?? null, source: 'paste', receivedAt: req.body.receivedAt, messageId: req.body.messageId ?? null }, req);
    reply.status(201);
    return r;
  });

  app.post('/waba-notices/:id/clear', { preHandler: app.requireUser(['admin']), schema: { tags: T, summary: 'Allow the notice\'s numbers again (unless another notice still names them)', params: z.object({ id: z.string().uuid() }), response: { 200: clearResult } } }, async (req) => clearNotice(app, req.params.id, req));

  app.post('/waba-notices/webhook-token', { preHandler: app.requireUser(['admin']), schema: { tags: T, summary: 'Make the token the Gmail script sends; shown once, the old one stops working', response: { 201: tokenDto } } }, async (req, reply) => {
    const token = randomToken(24);
    const config = { tokenHash: sha256(token).toString('hex'), createdAt: new Date().toISOString() };
    await app.db.insert(integrationSettings).values({ key: NOTICE_WEBHOOK_KEY, config, updatedBy: req.auth?.kind === 'user' ? req.auth.id : null, updatedAt: new Date() })
      .onConflictDoUpdate({ target: integrationSettings.key, set: { config, updatedBy: req.auth?.kind === 'user' ? req.auth.id : null, updatedAt: new Date() } });
    await audit(app.db, req, { action: 'waba_notice.token', entityType: 'integration_settings', entityId: NOTICE_WEBHOOK_KEY, changes: { after: { createdAt: config.createdAt } } });
    reply.status(201);
    return { token };
  });

  /** What the Gmail script posts: the email's subject, text and id, with the token in X-Notice-Token. */
  app.post('/webhooks/meta-notice', { schema: { tags: T, security: [], summary: 'Gmail script → CRM: a Meta policy email', body: applyBody, response: { 201: applyResult } } }, async (req, reply) => {
    const expected = await tokenHash();
    if (!expected) throw new AppError(503, 'not_configured', 'No webhook token has been made yet (WABA numbers → Meta notices → Make a token).');
    const presented = String(req.headers['x-notice-token'] ?? '');
    if (!presented || !safeEqual(Buffer.from(sha256(presented).toString('hex')), Buffer.from(expected))) throw new AppError(401, 'unauthorized', 'Wrong or missing X-Notice-Token');
    const r = await applyNotices(app, { text: req.body.text, subject: req.body.subject ?? null, source: 'webhook', receivedAt: req.body.receivedAt, messageId: req.body.messageId ?? null }, null);
    reply.status(201);
    return r;
  });
};

export default wabaNoticeRoutes;
