import type { FastifyInstance } from 'fastify';
import type { webhookSubscriptions } from '@aoe/db';
import { hmacSha256Hex } from './crypto.js';
import { getFetch, truncate } from './http.js';

export const DELIVERY_TIMEOUT_MS = 10_000;
/** Delay before attempt 2..6; after the sixth failure the delivery is `dead`. */
export const RETRY_SCHEDULE_MIN = [1, 5, 30, 120, 720] as const;
export const AUTO_DISABLE_AFTER_FAILURES = 20;

export type WebhookEnvelope = { id: string; type: string; occurredAt: string; data: Record<string, unknown> };
export interface PostResult { ok: boolean; status: number | null; body: string | null; durationMs: number; error: string | null }

type Subscription = Pick<typeof webhookSubscriptions.$inferSelect, 'url' | 'secretEnc' | 'headers'>;

export function signWebhook(secret: string, timestamp: string, body: string): string {
  return `v1=${hmacSha256Hex(secret, `${timestamp}.${body}`)}`;
}

/** Signs and POSTs one envelope. Never throws; transport errors land in `error`. */
export async function postWebhook(app: FastifyInstance, sub: Subscription, deliveryId: string, envelope: WebhookEnvelope): Promise<PostResult> {
  const body = JSON.stringify(envelope);
  const ts = Math.floor(Date.now() / 1000).toString();
  const headers: Record<string, string> = {
    ...(sub.headers ?? {}),
    'content-type': 'application/json',
    'user-agent': 'CRM-Webhooks/1',
    'X-AOE-Event': envelope.type, 'X-AOE-Delivery': deliveryId, 'X-AOE-Timestamp': ts,
    'X-AOE-Signature': signWebhook(app.cipher.decrypt(sub.secretEnc), ts, body),
  };
  const started = Date.now();
  try {
    const res = await getFetch()(sub.url, { method: 'POST', headers, body, signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS), redirect: 'manual' });
    const text = await res.text().catch(() => '');
    return { ok: res.status >= 200 && res.status < 300, status: res.status, body: truncate(text), durationMs: Date.now() - started, error: null };
  } catch (e) {
    const err = e as Error;
    const msg = err.name === 'TimeoutError' ? `timeout after ${DELIVERY_TIMEOUT_MS}ms` : (err.message || String(e));
    return { ok: false, status: null, body: null, durationMs: Date.now() - started, error: truncate(msg, 500) };
  }
}
