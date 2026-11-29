import type { FastifyInstance, FastifyReply } from 'fastify';
import { and, eq, gt, sql } from 'drizzle-orm';
import { campaignRecipients, exports as exportsTable } from '@aoe/db';
import { format } from '@fast-csv/format';
import { toLegacyDigits } from '@aoe/normaliser';
import { mkdir } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { Writable } from 'node:stream';
import { newId } from '../../lib/ids.js';
import { QUEUES } from '../../plugins/boss.js';
import { sendJob } from '../../lib/messaging-queues.js';
import { csvSafe } from '../../lib/csv.js';

export const STREAM_LIMIT = 20_000;
const COLUMNS = ['Name', 'Mobile', 'Email', 'Status', 'ErrorCode', 'ErrorTitle', 'ErrorDetail', 'SentAt', 'DeliveredAt', 'ReadAt', 'FailedAt', 'Wamid'];
const iso = (d: Date | null) => (d ? d.toISOString() : '');

/** Streams recipients as CSV rows into `out`, reading in keyset chunks of 5k. */
export async function writeRecipientsCsv(app: FastifyInstance, campaignId: string, status: string | undefined, out: Writable): Promise<number> {
  const csv = format({ headers: COLUMNS });
  const pump = pipeline(csv, out);
  let lastId = 0, count = 0;
  for (;;) {
    const rows = await app.db.select().from(campaignRecipients).where(and(
      eq(campaignRecipients.campaignId, campaignId), status ? eq(campaignRecipients.status, status as typeof campaignRecipients.$inferSelect.status) : undefined, gt(campaignRecipients.id, lastId),
    )).orderBy(campaignRecipients.id).limit(5000);
    for (const r of rows) {
      const ok = csv.write([r.name, toLegacyDigits(r.phoneE164), r.email, r.status, r.errorCode, r.errorTitle, r.errorDetail, iso(r.sentAt), iso(r.deliveredAt), iso(r.readAt), iso(r.failedAt), r.wamid].map(csvSafe));
      if (!ok) await new Promise<void>((res) => csv.once('drain', () => res()));
      count++;
    }
    if (rows.length < 5000) break;
    lastId = rows.at(-1)!.id;
  }
  csv.end();
  await pump;
  return count;
}

export async function countRecipients(app: FastifyInstance, campaignId: string, status: string | undefined): Promise<number> {
  const [r] = await app.db.select({ n: sql<number>`count(*)::int` }).from(campaignRecipients)
    .where(and(eq(campaignRecipients.campaignId, campaignId), status ? eq(campaignRecipients.status, status as typeof campaignRecipients.$inferSelect.status) : undefined));
  return r?.n ?? 0;
}

export function streamCsv(app: FastifyInstance, reply: FastifyReply, campaignId: string, status: string | undefined, filename: string) {
  reply.raw.writeHead(200, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${filename}"` });
  reply.hijack();
  writeRecipientsCsv(app, campaignId, status, reply.raw).catch((err) => { app.log.error({ err }, 'csv stream failed'); reply.raw.destroy(); });
}

/** Large exports: create an `exports` row and let the worker write the file under DATA_DIR/exports. */
export async function enqueueCsvExport(app: FastifyInstance, campaignId: string, status: string | undefined, createdBy: string | null) {
  const id = newId();
  await app.db.insert(exportsTable).values({ id, kind: 'campaign_recipients', params: { campaignId, status: status ?? null }, createdBy, expiresAt: new Date(Date.now() + app.config.EXPORT_TTL_HOURS * 3_600_000) });
  await sendJob(app, QUEUES.campaignExportCsv, { exportId: id }, { id });
  return id;
}

export async function runCsvExport(app: FastifyInstance, exportId: string) {
  const [e] = await app.db.select().from(exportsTable).where(eq(exportsTable.id, exportId)).limit(1);
  if (!e) return;
  const p = (e.params ?? {}) as { campaignId: string; status?: string | null };
  const dir = join(app.config.DATA_DIR, 'exports');
  await mkdir(dir, { recursive: true });
  const filePath = join(dir, `${exportId}.csv`);
  await app.db.update(exportsTable).set({ status: 'running' }).where(eq(exportsTable.id, exportId));
  try {
    const rowCount = await writeRecipientsCsv(app, p.campaignId, p.status ?? undefined, createWriteStream(filePath));
    await app.db.update(exportsTable).set({ status: 'succeeded', filePath, rowCount }).where(eq(exportsTable.id, exportId));
  } catch (err) {
    await app.db.update(exportsTable).set({ status: 'failed', error: (err as Error).message }).where(eq(exportsTable.id, exportId));
    throw err;
  }
}
