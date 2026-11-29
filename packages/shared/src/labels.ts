/**
 * `{prefix}-Batch-{seq}-B{group}-{suffix}-{end}` with empty parts dropped. A prefix that already ends in "Batch"
 * is not given a second one, so the default prefix "Batch" gives Batch-1-B1-B10-26-09-2026-AOEWEB.
 */
export function batchLabel(prefix: string | null | undefined, seq: number, suffix: string | null | undefined, end: string | null | undefined = BATCH_LABEL_END): string {
  const p = prefix?.trim();
  const word = p && /(^|[-_\s])batch$/i.test(p) ? null : 'Batch';
  const lo = Math.floor((seq - 1) / BATCH_GROUP) * BATCH_GROUP + 1;
  return [p, word, String(seq), `B${lo}-B${lo + BATCH_GROUP - 1}`, suffix?.trim(), end?.trim()].filter((x) => x).join('-');
}

/** the owner's batch IDs (4 Oct 2026): Batch-1-B1-B10-04-10-2026-AOEWEB … Batch-11-B11-B20-…: batches are named in groups of ten. */
export const BATCH_GROUP = 10;
export const BATCH_LABEL_END = 'AOEWEB';

/** Today's date in India as DD-MM-YYYY, the run label and the default batch-name suffix. */
export function istDateLabel(d = new Date()): string {
  const ist = new Date(d.getTime() + 5.5 * 3_600_000);
  return `${String(ist.getUTCDate()).padStart(2, '0')}-${String(ist.getUTCMonth() + 1).padStart(2, '0')}-${ist.getUTCFullYear()}`;
}
