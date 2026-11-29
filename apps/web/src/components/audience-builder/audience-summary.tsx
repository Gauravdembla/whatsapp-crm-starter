"use client";

import { leadSourceLabel } from "@aoe/shared";
import { AlertTriangle, Info, Loader2, ShieldCheck, Users } from "lucide-react";
import type { UseQueryResult } from "@tanstack/react-query";
import { formatCount } from "@/components/stat-tile";
import { ProblemError } from "@/components/problem-error";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import type { AudienceAdvisory, AudiencePreview } from "@/features/audience/types";

interface Props {
  preview: UseQueryResult<AudiencePreview>;
  hasSource: boolean;
  limit: number | null;
  /** Flips the matching advisory's include/exclude toggle. */
  onToggleAdvisory: (code: AudienceAdvisory["code"], include: boolean) => void;
}

const SAFETY_LABELS: Record<string, string> = { suppressed: "on the suppression list", noMobile: "without a mobile number", deleted: "deleted" };

/**
 * The live count and, below it, each advisory as a sentence with an Include / Exclude button —
 * the system advises, the operator decides.
 */
export function AudienceSummary({ preview, hasSource, limit, onToggleAdvisory }: Props) {
  const d = preview.data;
  const stale = preview.isFetching;

  if (!hasSource) {
    return (
      <Card className="border-dashed">
        <CardContent className="flex items-center gap-3 py-6 text-sm text-muted-foreground">
          <Users className="size-5 shrink-0" aria-hidden />
          Pick at least one source above and the count appears here.
        </CardContent>
      </Card>
    );
  }
  if (preview.isError) return <ProblemError error={preview.error} title="Could not count this audience" />;

  const safety = d?.breakdown.removedBySafetyRules;
  const removed = safety ? safety.suppressed + safety.noMobile + safety.deleted : 0;

  return (
    <Card>
      <CardContent className="space-y-4 py-5">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className={cn("text-3xl font-semibold tabular-nums transition-opacity", stale && "opacity-50")}>
            {d ? formatCount(d.selected, !d.countIsExact) : "—"}
          </span>
          <span className="text-sm text-muted-foreground">
            will be messaged
            {d && limit !== null && d.total > d.selected ? ` — ${formatCount(d.total, !d.countIsExact)} match, capped at your limit` : ""}
            {d && limit === null ? " (no limit set)" : ""}
          </span>
          {stale ? <Loader2 className="size-4 animate-spin text-muted-foreground" aria-label="Counting" /> : null}
        </div>

        {d?.topUp ? (
          <p className="text-sm">
            <span className="font-medium tabular-nums">{formatCount(d.topUp.fromSources)}</span> from your data sets
            {" + "}
            <span className="font-medium tabular-nums">{formatCount(d.topUp.fromTopUp)}</span> top up from other leads
            <span className="text-muted-foreground"> ({formatCount(d.topUp.topUpAvailable, !d.countIsExact)} other leads available)</span>
          </p>
        ) : null}

        {d && !d.countIsExact ? (
          <p className="text-xs text-muted-foreground">Estimated: the audience is larger than the preview reads exactly.</p>
        ) : null}

        {(d?.advisories ?? []).map((a, i) => (
          <div key={`${a.code}-${i}`} className={cn("flex flex-wrap items-center gap-3 rounded-lg border p-3 text-sm", a.code === "short_of_limit" ? "bg-muted/40" : "border-amber-300/60 bg-amber-50/60 dark:border-amber-800/60 dark:bg-amber-950/30")}>
            {a.code === "short_of_limit" ? <Info className="size-4 shrink-0 text-muted-foreground" aria-hidden /> : <AlertTriangle className="size-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden />}
            <span className="min-w-40 flex-1">
              {a.message}.{" "}
              {a.code !== "short_of_limit" ? (
                <span className="text-muted-foreground">{a.excludedNow ? "They are being excluded." : "They are included."}</span>
              ) : null}
            </span>
            {a.code === "short_of_limit" ? null : (
              <span className="flex gap-2">
                <Button type="button" size="sm" variant={a.excludedNow ? "outline" : "secondary"} onClick={() => onToggleAdvisory(a.code, true)} disabled={!a.excludedNow}>
                  Include them
                </Button>
                <Button type="button" size="sm" variant={a.excludedNow ? "secondary" : "outline"} onClick={() => onToggleAdvisory(a.code, false)} disabled={a.excludedNow}>
                  Exclude them
                </Button>
              </span>
            )}
          </div>
        ))}

        {d ? (
          <div className="grid gap-4 text-xs sm:grid-cols-2">
            {d.breakdown.byLeadSource.length ? (
              <div>
                <p className="mb-1.5 font-medium text-muted-foreground">By lead source{d?.topUp ? " (your data sets)" : ""}</p>
                <ul className="space-y-0.5">
                  {d.breakdown.byLeadSource.slice(0, 6).map((r) => (
                    <li key={r.value} className="flex justify-between gap-3"><span className="truncate">{leadSourceLabel(r.value)}</span><span className="tabular-nums text-muted-foreground">{formatCount(r.count)}</span></li>
                  ))}
                </ul>
              </div>
            ) : null}
            <div>
              <p className="mb-1.5 font-medium text-muted-foreground">Last messaged{d?.topUp ? " (your data sets)" : ""}</p>
              <ul className="space-y-0.5">
                {d.breakdown.byRecency.filter((b) => b.count > 0).map((b) => (
                  <li key={b.bucket} className="flex justify-between gap-3"><span>{b.bucket}</span><span className="tabular-nums text-muted-foreground">{formatCount(b.count)}</span></li>
                ))}
              </ul>
            </div>
          </div>
        ) : null}

        {safety && removed > 0 ? (
          <p className="flex items-start gap-2 text-xs text-muted-foreground">
            <ShieldCheck className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            <span>
              {d?.topUp ? "From your data sets, always removed: " : "Always removed: "}{Object.entries(safety).filter(([, n]) => n > 0).map(([k, n]) => `${formatCount(n)} ${SAFETY_LABELS[k] ?? k}`).join(", ")}.
            </span>
          </p>
        ) : null}
        {d ? <p className="text-[11px] text-muted-foreground">Counted in {d.tookMs} ms.</p> : null}
      </CardContent>
    </Card>
  );
}
