import { stat } from 'node:fs/promises';
import { and, desc, eq, lt, or } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { exports as exportsTable } from '@aoe/db';
import { audit } from '../../lib/audit.js';
import { decodeCursor, encodeCursor } from '../../lib/cursor.js';
import { AppError, badRequest, conflict, notFound } from '../../lib/errors.js';
import { newId } from '../../lib/ids.js';
import { enqueueTrackedJob } from '../../lib/jobs.js';
import { QUEUES } from '../../plugins/boss.js';
import { countContacts } from '../contacts/counts.js';
import { resolveTarget } from '../contacts/service.js';
import { customFieldRegistry } from '../custom-fields/registry.js';
import { EXPORT_CORE_FIELDS, type CreateExportInput, type ExportDto } from './schemas.js';

export type ExportRow = typeof exportsTable.$inferSelect;
export const CONTACTS_EXPORT_KIND = 'contacts';

const isExpired = (r: ExportRow, now = new Date()) => r.error === 'expired' || (!!r.expiresAt && r.expiresAt < now);
const filenameOf = (r: ExportRow) => `${r.kind.replace(/[^a-z0-9_-]/gi, '-')}-${r.id}.csv`;

export const toExportDto = (r: ExportRow): ExportDto => ({
  id: r.id, kind: r.kind, status: r.status, jobId: r.jobId, rowCount: r.rowCount, params: r.params, error: r.error, filename: filenameOf(r),
  ready: r.status === 'succeeded' && !isExpired(r), expired: isExpired(r), createdBy: r.createdBy, createdAt: r.createdAt, expiresAt: r.expiresAt,
});

export function exportsService(app: FastifyInstance) {
  const db = app.db;
  const registry = customFieldRegistry(app);

  async function getRow(id: string): Promise<ExportRow> {
    const [r] = await db.select().from(exportsTable).where(eq(exportsTable.id, id)).limit(1);
    if (!r) throw notFound('Export');
    return r;
  }

  /** Validates target and fields now (400) so the job cannot fail on user input later. */
  async function create(body: CreateExportInput, req: FastifyRequest) {
    const resolver = await registry.load();
    const predicate = resolveTarget(body.target, resolver);
    for (const f of body.fields) {
      if ((EXPORT_CORE_FIELDS as readonly string[]).includes(f)) continue;
      if (!f.startsWith('cf.') || !resolver.resolve(f.slice(3))) throw badRequest(`Unknown export field "${f}"`, { field: f, allowed: [...EXPORT_CORE_FIELDS, 'cf.<key>'] });
    }
    const total = 'ids' in body.target ? body.target.ids.length : (await countContacts(db, { mode: 'estimate', where: predicate })).count;
    const id = newId();
    const createdBy = req.auth?.kind === 'user' ? req.auth.id : null;
    const jobId = await db.transaction(async (tx) => {
      await tx.insert(exportsTable).values({ id, kind: CONTACTS_EXPORT_KIND, params: { target: body.target, fields: body.fields, format: body.format }, createdBy, expiresAt: new Date(Date.now() + app.config.EXPORT_TTL_HOURS * 3_600_000) });
      const jobId = await enqueueTrackedJob(app, QUEUES.exportsCsv, { exportId: id, actor: req.auth }, { createdBy, total, db: tx });
      await tx.update(exportsTable).set({ jobId }).where(eq(exportsTable.id, id));
      await audit(tx, req, { action: 'export.create', entityType: 'export', entityId: id, jobId, changes: { after: { fields: body.fields, target: 'ids' in body.target ? { ids: body.target.ids.length } : body.target } } });
      return jobId;
    });
    return { exportId: id, jobId };
  }

  async function list(q: { cursor?: string | undefined; limit: number; kind?: string | undefined }) {
    const c = decodeCursor<{ t: string; i: string }>(q.cursor);
    const after = c ? or(lt(exportsTable.createdAt, new Date(c.t)), and(eq(exportsTable.createdAt, new Date(c.t)), lt(exportsTable.id, c.i))) : undefined;
    const rows = await db.select().from(exportsTable).where(and(after, q.kind ? eq(exportsTable.kind, q.kind) : undefined))
      .orderBy(desc(exportsTable.createdAt), desc(exportsTable.id)).limit(q.limit + 1);
    const hasMore = rows.length > q.limit;
    const page = rows.slice(0, q.limit);
    const last = page.at(-1);
    return { data: page.map(toExportDto), pageInfo: { hasMore, nextCursor: hasMore && last ? encodeCursor({ t: last.createdAt.toISOString(), i: last.id }) : null } };
  }

  /** Resolves a download to a file on disk: 410 once expired (or the file is gone), 409 while the job is still running. */
  async function fileFor(id: string): Promise<{ row: ExportRow; path: string; size: number; filename: string }> {
    const row = await getRow(id);
    if (isExpired(row)) throw new AppError(410, 'export_expired', 'This export has expired; create a new one');
    if (row.status === 'failed') throw conflict('export_failed', row.error ?? 'Export failed');
    if (row.status !== 'succeeded' || !row.filePath) throw conflict('export_not_ready', `Export is ${row.status}`);
    const size = await stat(row.filePath).then(s => s.size).catch(() => null);
    if (size === null) throw new AppError(410, 'export_expired', 'The export file is no longer available');
    return { row, path: row.filePath, size, filename: filenameOf(row) };
  }

  return { create, list, fileFor, get: async (id: string) => toExportDto(await getRow(id)) };
}
