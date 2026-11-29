/**
 * The payments import matched people by phone only (a bug since fixed), so a payer already in the
 * CRM under a different number was created a second time. This folds each of those back into the
 * contact that was already there, which is the one with the send history.
 *
 *   tsx scripts/merge-payment-duplicates.ts [--dry-run] [--limit 50]
 */
import { sql } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { contactMergeService } from '../src/modules/contacts/merge.js';
import type { FastifyRequest } from 'fastify';

const dryRun = process.argv.includes('--dry-run');
const limitArg = process.argv.indexOf('--limit');
const limit = limitArg === -1 ? 5000 : Number(process.argv[limitArg + 1] ?? 5000);

const app = await buildApp();
const merges = contactMergeService(app);
/** The script acts as the system, the same actor the imports audit under. */
const asSystem = { auth: null } as unknown as FastifyRequest;

/**
 * A payer with no email whose own payment row names one that another contact already holds: the
 * two records are the same person under two numbers. The one holding the address survives, since
 * it is the one with the send history; the merge itself keeps the customer's details.
 */
const { rows } = await app.pool.query<{ dup: string; survivor: string; addr: string }>(
  `with gap as (
     select distinct on (c.id) c.id as dup, lower(trim(p.raw->'row'->>4)) as addr
     from contacts c join payments p on p.contact_id = c.id
     where c.email is null and c.deleted_at is null and p.raw->'row'->>4 like '%@%'
     order by c.id, p.paid_at desc
   )
   select gap.dup, s.id as survivor, gap.addr
   from gap join contacts s on s.email = gap.addr and s.id <> gap.dup and s.deleted_at is null
   limit $1`, [limit],
);
console.log(`${rows.length} duplicate(s) to fold${dryRun ? ' (dry run)' : ''}`);

let merged = 0, failed = 0;
for (const r of rows) {
  if (dryRun) { merged++; continue; }
  try {
    const out = await merges.merge(r.survivor, r.dup, asSystem);
    merged++;
    if (merged % 25 === 0) console.log(`  ${merged}/${rows.length}`);
    if (out.lifecycleChanged) { /* the survivor is now a customer */ }
  } catch (err) {
    failed++;
    console.error(`  ${r.addr}: ${(err as Error).message}`);
  }
}

// The address is on the survivor now; the marker would only be misleading if left behind.
if (!dryRun && merged) {
  await app.db.execute(sql`update contacts set attributes = attributes - 'payment_email'
    where attributes ? 'payment_email' and deleted_at is not null`);
}
console.log(JSON.stringify({ merged, failed }));
await app.close();
process.exit(failed ? 1 : 0);
