import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { batchRuns } from '@aoe/db';
import { QUEUES } from '../../plugins/boss.js';
import { pgArray } from '../../lib/sql.js';

type RunRow = typeof batchRuns.$inferSelect;

export const EXPORT_STATES = ['none', 'waiting', 'queued', 'exporting', 'exported', 'failed', 'not_exported'] as const;
export type ExportState = (typeof EXPORT_STATES)[number];

/**
 * What happened to the Sheet export, as opposed to `exportTarget`, which is only what was asked for.
 * A run left `ready` with no error and no queued job is one whose export was never dispatched.
 */
export function exportState(r: Pick<RunRow, 'exportTarget' | 'status' | 'error'>, queued: boolean): ExportState {
  if (r.exportTarget !== 'sheet') return 'none';
  if (r.status === 'reserving') return 'waiting';
  if (r.status === 'exported') return 'exported';
  // `exporting` with no job behind it was cut off by a restart.
  if (r.status === 'exporting') return queued ? 'exporting' : 'not_exported';
  if (r.status === 'ready' && r.error) return 'failed';
  return queued ? 'queued' : 'not_exported';
}

export const sheetUrl = (r: Pick<RunRow, 'status' | 'sheetSpreadsheetId'>): string | null =>
  r.status === 'exported' && r.sheetSpreadsheetId ? `https://docs.google.com/spreadsheets/d/${r.sheetSpreadsheetId}` : null;

/** Runs with a `batch.export` job still waiting or running. */
export async function queuedExports(app: FastifyInstance, runIds: string[]): Promise<Set<string>> {
  if (!runIds.length) return new Set();
  const r = await app.db.execute(sql`
    select distinct data->>'runId' as id from pgboss.job
    where name = ${QUEUES.batchExport} and state in ('created', 'retry', 'active') and data->>'runId' = any(${pgArray(runIds, 'text')})`);
  return new Set((r.rows as { id: string }[]).map((x) => x.id));
}
