"use client";

import { Loader2, X } from "lucide-react";
import { leadSourceLabel } from "@aoe/shared";
import { formatCount } from "@/components/stat-tile";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export interface Quota {
  source: string;
  limit: number;
}

interface Props {
  quotas: Quota[];
  onChange: (next: Quota[]) => void;
  /** How many each source can actually supply, from the live preview. */
  available?: Record<string, number>;
  /** A new count is on its way: the figures shown may be from the previous one. */
  updating?: boolean;
}

/** How many to take from each chosen data set — 10k from one, 20k from another. */
export function QuotaRows({ quotas, onChange, available, updating = false }: Props) {
  if (!quotas.length) return null;
  // What will really be taken: a number above the data set's supply only ever gets the supply.
  const takes = (q: Quota) => { const have = available?.[q.source]; return have === undefined ? q.limit || 0 : Math.min(q.limit || 0, have); };
  const total = quotas.reduce((sum, q) => sum + takes(q), 0);
  const allKnown = quotas.every((q) => available?.[q.source] !== undefined);
  const takeAll = () => onChange(quotas.map((q) => ({ ...q, limit: available?.[q.source] ?? q.limit })));

  const setLimit = (source: string, limit: number) =>
    onChange(quotas.map((q) => (q.source === source ? { ...q, limit } : q)));

  return (
    <div className="space-y-2 rounded-md border p-3">
      <p className="flex items-center justify-between gap-2 text-sm font-medium">
        <span>How many from each?</span>
        {allKnown && !updating ? <Button type="button" variant="outline" size="sm" className="h-7 text-xs font-normal" onClick={takeAll}>Take all available</Button> : null}
        {updating ? <span className="text-muted-foreground inline-flex items-center gap-1 text-xs font-normal"><Loader2 className="size-3 animate-spin" aria-hidden />updating…</span> : null}
      </p>
      {quotas.map((q) => {
        const have = available?.[q.source];
        // The number is held to the supply, so "short" means the whole data set is being taken.
        const short = have !== undefined && have <= q.limit && have < 1000;
        return (
          <div key={q.source} className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-sm" title={leadSourceLabel(q.source)}>{leadSourceLabel(q.source)}</span>
            {have !== undefined ? (
              <span className={`${short ? "text-xs text-amber-700 dark:text-amber-400" : "text-muted-foreground text-xs"}${updating ? " opacity-50" : ""}`}>
                {have === 0 ? "none available, nothing taken" : short ? `only ${formatCount(have)} available, taking all` : `${formatCount(have)} available`}
              </span>
            ) : null}
            <Input
              type="number"
              min={0}
              inputMode="numeric"
              aria-label={`How many from ${leadSourceLabel(q.source)}`}
              className="w-28"
              max={have}
              value={have === undefined ? q.limit || "" : Math.min(q.limit || 0, have)}
              onChange={(e) => setLimit(q.source, Math.min(have ?? Number.MAX_SAFE_INTEGER, Math.max(0, Number(e.target.value))))}
            />
            <Button
              type="button" variant="ghost" size="sm" className="h-8 px-2 text-xs"
              disabled={have === undefined || have === q.limit}
              title={have !== undefined ? `Take all ${formatCount(have)}` : undefined}
              onClick={() => have !== undefined && setLimit(q.source, have)}
            >
              All
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={`Remove ${q.source}`}
              onClick={() => onChange(quotas.filter((x) => x.source !== q.source))}
            >
              <X className="size-4" />
            </Button>
          </div>
        );
      })}
      <p className="text-muted-foreground border-t pt-2 text-xs">
        Takes <span className="text-foreground font-medium tabular-nums">{formatCount(total)}</span> in all{updating ? " (updating…)" : ""}. Each share is filled on its own,
        so a data set that runs short never eats into another&rsquo;s.
      </p>
    </div>
  );
}
