/**
 * Re-runs stored webhook payloads through the current processor. Callbacks received before a
 * processing rule existed were marked processed and then had no effect; nothing in the pipeline
 * is destructive, so replaying them only fills in what the old code could not record.
 *
 *   tsx scripts/replay-inbox.ts --before 2026-09-23T05:00:00+05:30 [--dry-run]
 */
import { buildApp } from '../src/app.js';
import { processInboxPayload } from '../src/modules/meta-webhooks/process.js';

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
};

const before = arg('before');
if (!before) throw new Error('--before <iso timestamp> is required');
const dryRun = process.argv.includes('--dry-run');

const app = await buildApp({ startBoss: false });
const { rows } = await app.pool.query<{ id: string; payload: unknown }>(
  `select id, payload from webhook_inbox
   where signature_valid and received_at < $1::timestamptz
   order by id`, [before],
);
console.log(`${rows.length} stored payload(s) to replay${dryRun ? ' (dry run)' : ''}`);

let done = 0, failed = 0;
const totals = { statuses: 0, updated: 0, external: 0, messages: 0, optOuts: 0 };
for (const row of rows) {
  if (dryRun) { done++; continue; }
  try {
    const s = await processInboxPayload(app, row.payload as Parameters<typeof processInboxPayload>[1]);
    totals.statuses += s.statuses; totals.updated += s.updated; totals.external += s.external;
    totals.messages += s.messages; totals.optOuts += s.optOuts;
    done++;
  } catch (err) {
    failed++;
    app.log.error({ err, id: row.id }, 'replay failed');
  }
  if (done % 200 === 0) console.log(`  ${done}/${rows.length}`);
}
console.log(JSON.stringify({ replayed: done, failed, ...totals }));
await app.close();
process.exit(failed ? 1 : 0);
