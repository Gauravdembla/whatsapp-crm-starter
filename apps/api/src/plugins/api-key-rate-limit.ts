import fp from 'fastify-plugin';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { AppError } from '../lib/errors.js';

const WINDOW_MS = 60_000;
const SWEEP_EVERY = 5_000;

/**
 * Per-API-key sliding window over the last minute, keyed by key id and capped at `api_keys.rate_limit_per_min`.
 * In-memory (one process per API instance is the deployment model); user sessions are not limited here.
 */
export function slidingWindow(now: () => number = Date.now) {
  const hits = new Map<string, number[]>();
  let checks = 0;
  const sweep = (t: number) => { for (const [k, v] of hits) if ((v.at(-1) ?? 0) <= t - WINDOW_MS) hits.delete(k); };
  return {
    /** Records a hit unless the key is over its limit; returns what the response headers need. */
    hit(key: string, limit: number): { allowed: boolean; remaining: number; retryAfterSeconds: number } {
      const t = now();
      if (++checks % SWEEP_EVERY === 0) sweep(t);
      const list = hits.get(key) ?? [];
      let drop = 0;
      while (drop < list.length && list[drop]! <= t - WINDOW_MS) drop++;
      const live = drop ? list.slice(drop) : list;
      if (live.length >= limit) {
        hits.set(key, live);
        return { allowed: false, remaining: 0, retryAfterSeconds: Math.max(1, Math.ceil((live[0]! + WINDOW_MS - t) / 1000)) };
      }
      live.push(t);
      hits.set(key, live);
      return { allowed: true, remaining: limit - live.length, retryAfterSeconds: 0 };
    },
    reset() { hits.clear(); },
  };
}

export default fp(async (app: FastifyInstance) => {
  const window = slidingWindow();
  app.decorate('apiKeyRateLimit', window);
  app.addHook('onRequest', async (req: FastifyRequest, reply: FastifyReply) => {
    if (req.auth?.kind !== 'api_key') return;
    const limit = req.auth.rateLimitPerMin;
    const r = window.hit(req.auth.id, limit);
    reply.header('x-ratelimit-limit', String(limit));
    reply.header('x-ratelimit-remaining', String(r.remaining));
    if (r.allowed) return;
    reply.header('retry-after', String(r.retryAfterSeconds));
    throw new AppError(429, 'rate_limited', `API key rate limit of ${limit} requests per minute exceeded`, { limit, retryAfterSeconds: r.retryAfterSeconds });
  });
}, { name: 'api-key-rate-limit', dependencies: ['auth'] });

declare module 'fastify' {
  interface FastifyInstance { apiKeyRateLimit: ReturnType<typeof slidingWindow> }
}
