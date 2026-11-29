import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { eq } from 'drizzle-orm';
import { metaApps } from '@aoe/db';
import { hmacSha256Hex, safeEqual } from '../../lib/crypto.js';
import { QUEUES, ensureQueue } from '../../plugins/boss.js';
import { MESSAGING_QUEUE_OPTIONS } from '../../lib/messaging-queues.js';

interface Payload { entry?: { id?: string; changes?: { value?: { metadata?: { phone_number_id?: string } } }[] }[] }

/** Public Meta webhook receiver: verification handshake + event intake, authenticated by signature or verify token (stored, then processed by the worker). */
const metaWebhookRoutes: FastifyPluginAsyncZod = async (app) => {
  const T = ['webhooks'];
  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_req, body, done) => done(null, body));

  app.get('/webhooks/meta/:appSlug', {
    schema: { tags: T, security: [], params: z.object({ appSlug: z.string() }), querystring: z.object({ 'hub.mode': z.string().optional(), 'hub.verify_token': z.string().optional(), 'hub.challenge': z.string().optional() }) },
  }, async (req, reply) => {
    const [ma] = await app.db.select({ verifyToken: metaApps.verifyToken }).from(metaApps).where(eq(metaApps.slug, req.params.appSlug)).limit(1);
    const q = req.query;
    if (!ma || q['hub.mode'] !== 'subscribe' || !q['hub.verify_token'] || !safeEqual(Buffer.from(q['hub.verify_token']), Buffer.from(ma.verifyToken))) {
      return reply.status(403).type('text/plain').send('forbidden');
    }
    return reply.status(200).type('text/plain').send(q['hub.challenge'] ?? '');
  });

  app.post('/webhooks/meta/:appSlug', {
    schema: {
      tags: T, security: [], params: z.object({ appSlug: z.string() }),
      summary: 'Receive WhatsApp status callbacks and inbound messages',
      description: 'Authenticated either by `X-Hub-Signature-256` (what Meta itself sends) or, for a relay that cannot sign, by the app\'s verify token in `X-AOE-Webhook-Token` or `?token=`. A payload that carries neither is stored unprocessed and answered 401.',
      querystring: z.object({ token: z.string().optional().describe('The app verify token, for relays that cannot sign the body. Prefer the X-AOE-Webhook-Token header: a query string is logged.') }),
    },
  }, async (req, reply) => {
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from(typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {}));
    const [ma] = await app.db.select({ appSecretEnc: metaApps.appSecretEnc, verifyToken: metaApps.verifyToken }).from(metaApps).where(eq(metaApps.slug, req.params.appSlug)).limit(1);
    if (!ma) return reply.status(404).type('text/plain').send('unknown app');
    let payload: Payload;
    try { payload = JSON.parse(raw.toString('utf8')) as Payload; } catch { return reply.status(400).type('text/plain').send('invalid json'); }
    const sig = String(req.headers['x-hub-signature-256'] ?? '').replace(/^sha256=/, '');
    const secret = ma.appSecretEnc ? app.cipher.decrypt(ma.appSecretEnc) : null;
    const signed = !!secret && sig.length === 64 && safeEqual(Buffer.from(sig, 'hex'), Buffer.from(hmacSha256Hex(secret, raw), 'hex'));
    const presented = String(req.headers['x-aoe-webhook-token'] ?? req.query.token ?? '');
    const valid = signed || (presented.length > 0 && safeEqual(Buffer.from(presented), Buffer.from(ma.verifyToken)));
    const wabaId = payload.entry?.[0]?.id ?? null;
    const phoneNumberId = payload.entry?.[0]?.changes?.[0]?.value?.metadata?.phone_number_id ?? null;

    if (!valid) {
      await app.pool.query('insert into webhook_inbox (app_slug, waba_id, phone_number_id, signature_valid, payload) values ($1, $2, $3, false, $4::jsonb)', [req.params.appSlug, wabaId, phoneNumberId, raw.toString('utf8')]);
      req.log.warn({ appSlug: req.params.appSlug }, 'meta webhook: no valid signature or token');
      return reply.status(401).type('text/plain').send('invalid signature');
    }

    await ensureQueue(app.boss, QUEUES.webhookInboxProcess, MESSAGING_QUEUE_OPTIONS[QUEUES.webhookInboxProcess]);
    const forward = !!app.config.LEGACY_WEBHOOK_FORWARD_URL;
    if (forward) await ensureQueue(app.boss, QUEUES.webhookForwardLegacy, MESSAGING_QUEUE_OPTIONS[QUEUES.webhookForwardLegacy]);
    const client = await app.pool.connect();
    try {
      await client.query('begin');
      const { rows } = await client.query<{ id: string }>('insert into webhook_inbox (app_slug, waba_id, phone_number_id, signature_valid, payload) values ($1, $2, $3, true, $4::jsonb) returning id', [req.params.appSlug, wabaId, phoneNumberId, raw.toString('utf8')]);
      const inboxId = Number(rows[0]!.id);
      const db = { executeSql: (text: string, values?: unknown[]) => client.query(text, values as unknown[]) };
      await app.boss.send(QUEUES.webhookInboxProcess, { inboxId }, { db });
      if (forward) await app.boss.send(QUEUES.webhookForwardLegacy, { inboxId }, { db });
      await client.query('commit');
    } catch (err) {
      await client.query('rollback').catch(() => {});
      throw err;
    } finally { client.release(); }
    return reply.status(200).type('text/plain').send('EVENT_RECEIVED');
  });
};
export default metaWebhookRoutes;
