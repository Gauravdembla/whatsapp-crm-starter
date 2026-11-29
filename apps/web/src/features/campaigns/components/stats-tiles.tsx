import { StatTile, formatCount } from "@/components/stat-tile";
import { cn } from "@/lib/utils";
import type { CampaignStats } from "@/features/campaigns/types";

export const STAT_KEYS = ["total", "sent", "delivered", "read", "failed"] as const;
export type StatKey = (typeof STAT_KEYS)[number];

const LABEL: Record<StatKey, string> = { total: "All", sent: "Sent", delivered: "Delivered", read: "Read", failed: "Failed" };
const TONE: Record<StatKey, string> = {
  total: "text-foreground",
  sent: "text-sky-700 dark:text-sky-300",
  delivered: "text-emerald-700 dark:text-emerald-300",
  read: "text-emerald-800 dark:text-emerald-200",
  failed: "text-red-700 dark:text-red-300",
};

export const pct = (n: number, total: number) => (total ? `${Math.round((n / total) * 1000) / 10}%` : "—");

/** Compact `total · sent · delivered · read · failed` row for table cells. */
export function InlineStats({ stats, className }: { stats: CampaignStats; className?: string }) {
  return (
    <div className={cn("flex items-center gap-3 text-xs tabular-nums", className)}>
      {STAT_KEYS.map((k) => (
        <span key={k} className="flex flex-col leading-tight">
          <span className={cn("font-medium", TONE[k])}>{formatCount(stats[k])}</span>
          <span className="text-[10px] tracking-wide text-muted-foreground uppercase">{LABEL[k]}</span>
        </span>
      ))}
    </div>
  );
}

/** Skipped (do-not-contact, invalid number) and cancelled recipients have no tile, so they must not vanish from the totals. */
function totalHint(s: CampaignStats) {
  return [
    `${formatCount(s.queued + s.sending)} pending`,
    s.skipped ? `${formatCount(s.skipped)} skipped` : null,
    s.cancelled ? `${formatCount(s.cancelled)} cancelled` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

interface StatsTilesProps {
  stats: CampaignStats | undefined;
  loading?: boolean;
  /** When set, tiles act as filters and highlight the active one. */
  active?: StatKey | null;
  onSelect?: (k: StatKey) => void;
  /** Rendered inside each tile's hint slot, e.g. a download button. */
  extra?: (k: StatKey) => React.ReactNode;
}

export function StatsTiles({ stats, loading, active, onSelect, extra }: StatsTilesProps) {
  const total = stats?.total ?? 0;
  return (
    <div className="grid gap-3 grid-cols-2 sm:grid-cols-3 xl:grid-cols-5">
      {STAT_KEYS.map((k) => {
        const n = stats?.[k] ?? 0;
        const hint = (
          <span className="flex items-center justify-between gap-2">
            <span>{k === "total" ? (stats ? totalHint(stats) : "") : pct(n, total)}</span>
            {extra?.(k)}
          </span>
        );
        const tile = (
          <StatTile
            label={LABEL[k]}
            value={<span className={TONE[k]}>{formatCount(n)}</span>}
            hint={hint}
            loading={loading}
            className={cn(onSelect && "cursor-pointer transition-colors hover:bg-accent/40", active === k && "ring-2 ring-ring")}
          />
        );
        return onSelect ? (
          <div
            key={k} role="button" tabIndex={0} aria-pressed={active === k}
            onClick={() => onSelect(k)}
            onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onSelect(k); } }}
            className="rounded-xl text-left focus-visible:outline-2 focus-visible:outline-ring"
          >
            {tile}
          </div>
        ) : (
          <div key={k}>{tile}</div>
        );
      })}
    </div>
  );
}
