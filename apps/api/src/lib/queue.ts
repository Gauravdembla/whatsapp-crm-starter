import type { FastifyInstance } from 'fastify';
import type { PgBoss, SendOptions, Db as BossDb } from 'pg-boss';
import { sql, type SQL } from 'drizzle-orm';
import type { DbTx } from '@aoe/db';
import { ensureQueue, type QueueName, type QueueCreateOptions } from '../plugins/boss.js';

const ensured = new WeakMap<PgBoss, Set<string>>();

/** `boss.send` that creates the queue on first use (cached per boss instance). Returns null when a policy dropped the job. */
export async function sendJob(app: FastifyInstance, queue: QueueName, data: Record<string, unknown>, opts: SendOptions & { queueOptions?: QueueCreateOptions } = {}): Promise<string | null> {
  let set = ensured.get(app.boss);
  if (!set) { set = new Set(); ensured.set(app.boss, set); }
  if (!set.has(queue)) { await ensureQueue(app.boss, queue, opts.queueOptions); set.add(queue); }
  const { queueOptions: _queueOptions, ...sendOpts } = opts;
  return app.boss.send(queue, data, sendOpts);
}

/** Rebinds `$n` placeholders so a pg-boss statement can run on a Drizzle transaction. */
function bindParams(text: string, values: unknown[]): SQL {
  const parts = text.split(/\$(\d+)/);
  const chunks: SQL[] = [];
  parts.forEach((p, i) => {
    if (i % 2 === 0) { if (p) chunks.push(sql.raw(p)); }
    else chunks.push(sql`${values[Number(p) - 1]}`);
  });
  return sql.join(chunks);
}

/** Lets pg-boss enqueue inside a Drizzle transaction so the job exists only if the transaction commits. */
export function txDatabase(tx: DbTx): BossDb {
  return {
    async executeSql(text, values = []) {
      const r = await tx.execute(bindParams(text, values));
      return { rows: r.rows as unknown[] };
    },
  };
}
