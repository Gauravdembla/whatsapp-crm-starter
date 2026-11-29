import { bmCode } from './registry.js';

/** A live answer from Meta older than this is not trusted over the sheet. */
const LIVE_FRESH_MS = 6 * 3_600_000;

/** the owner (6 Oct 2026): a BM sends at most 75% of its daily limit, leaving room under Meta's spam rate. */
export const BM_CAP_SHARE = 0.75;
const LIMITS: Record<string, number> = { '250': 250, '1K': 1_000, '2K': 2_000, '10K': 10_000, '100K': 100_000 };
export const bmDailyCap = (limit: string | null) => { const n = limit ? LIMITS[limit.toUpperCase()] : undefined; return n ? Math.floor(n * BM_CAP_SHARE) : null; };

interface Stored { sheet_quality: string | null; sheet_limit: string | null; sheet_status: string | null; live_quality: string | null; live_status: string | null; live_bm_limit: string | null; excluded_reason: string | null; liveCheckedAt: Date | null }

/** Meta's live values when fresh, else the sheet's; never suggested when the sheet or Meta says so. */
export function effective(r: Stored) {
  const live = !!r.liveCheckedAt && Date.now() - r.liveCheckedAt.getTime() < LIVE_FRESH_MS;
  const quality = (live ? r.live_quality : null) ?? r.sheet_quality;
  const status = (live ? r.live_status : null) ?? r.sheet_status;
  const limit = (live ? r.live_bm_limit : null) ?? r.sheet_limit;
  const excludedReason = r.excluded_reason
    ?? (status && status !== 'CONNECTED' ? (/pending/i.test(status) ? 'PENDING' : `${live ? 'Meta' : 'Sheet'} says ${status}`) : null);
  return { quality, qualitySource: quality ? (live && r.live_quality ? 'meta' as const : 'sheet' as const) : null, status, limit, excludedReason };
}

interface RegistryRow extends Omit<Stored, 'liveCheckedAt'> { number: string; bm: string | null; platform: string; live_checked_at: string | null }

/**
 * The registry as the planner's pool: effective rating, limit and exclusion for each number. A BM blocked in the
 * settings is excluded here as well, so a new block (VS1, 15 Oct 2026) holds before the half-hourly refresh rewrites the stored reason.
 */
export function poolFromRegistry(rows: RegistryRow[], excludedBms: string[] = []) {
  return rows.map((r) => {
    const e = effective({ ...r, liveCheckedAt: r.live_checked_at ? new Date(r.live_checked_at) : null });
    const bm = r.bm ? bmCode(r.bm) : null;
    const excludedReason = e.excludedReason ?? (bm && excludedBms.includes(bm) ? `${bm} numbers are not used for campaigns` : null);
    return { number: r.number, bm: r.bm, platform: r.platform, limit: e.limit, quality: e.quality, qualitySource: e.qualitySource, sheetQuality: r.sheet_quality, excludedReason };
  });
}
