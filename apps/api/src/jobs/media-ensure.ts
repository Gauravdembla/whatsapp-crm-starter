import { and, eq } from 'drizzle-orm';
import { mediaAssets, whatsappConnections } from '@aoe/db';
import type { FastifyInstance } from 'fastify';
import { createHash } from 'node:crypto';
import { registerJob } from './registry.js';
import { QUEUES } from '../plugins/boss.js';
import { MESSAGING_QUEUE_OPTIONS } from '../lib/messaging-queues.js';
import { providerFor } from '../lib/whatsapp/index.js';
import { newId } from '../lib/ids.js';

const MEDIA_TTL_DAYS = 29;
const MAX_BYTES = 100 * 1024 * 1024;

/** Uploads a header media URL to Meta once per (connection, sha256(url)); the pump then sends by media id instead of link. */
export async function ensureMedia(app: FastifyInstance, connectionId: string, url: string): Promise<string | null> {
  const sha = createHash('sha256').update(url).digest('hex');
  const [existing] = await app.db.select().from(mediaAssets).where(and(eq(mediaAssets.connectionId, connectionId), eq(mediaAssets.sha256, sha))).limit(1);
  if (existing?.metaMediaId && (!existing.expiresAt || existing.expiresAt > new Date())) return existing.metaMediaId;
  const [conn] = await app.db.select().from(whatsappConnections).where(eq(whatsappConnections.id, connectionId)).limit(1);
  if (!conn) return null;

  const res = await fetch(url, { signal: AbortSignal.timeout(60_000), redirect: 'follow' });
  if (!res.ok) throw new Error(`media download failed: HTTP ${res.status}`);
  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.length > MAX_BYTES) throw new Error('media larger than 100 MB');
  const mime = (res.headers.get('content-type') ?? 'application/octet-stream').split(';')[0]!.trim();
  const filename = decodeURIComponent(new URL(url).pathname.split('/').pop() || 'file');
  const up = await providerFor(app, conn).uploadMedia({ buffer, mime, filename });
  if (!up.ok) throw new Error(`media upload failed: ${up.error.code} ${up.error.message}`);

  const expiresAt = new Date(Date.now() + MEDIA_TTL_DAYS * 86_400_000);
  await app.db.insert(mediaAssets).values({ id: newId(), connectionId, sourceUrl: url, sha256: sha, mime, metaMediaId: up.mediaId, uploadedAt: new Date(), expiresAt })
    .onConflictDoUpdate({ target: [mediaAssets.connectionId, mediaAssets.sha256], set: { mime, metaMediaId: up.mediaId, uploadedAt: new Date(), expiresAt } });
  return up.mediaId;
}

registerJob<{ connectionId: string; url: string }>({
  queue: QUEUES.mediaEnsure, options: MESSAGING_QUEUE_OPTIONS[QUEUES.mediaEnsure],
  async handler(app, jobs) { for (const j of jobs) await ensureMedia(app, j.data.connectionId, j.data.url); },
});
