"use client";

import Link from "next/link";
import { useMemo } from "react";
import { ArrowRight, Radio } from "lucide-react";
import { useConnectionUsage } from "@/features/connections/hooks";
import { ProviderBadge } from "@/features/connections/components/connection-badges";
import { formatDateTime, formatRelativeFloor } from "@/lib/format/date";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { ProblemError } from "@/components/problem-error";

const SHOWN = 5;

/** The five numbers used most recently, so the same sender is not picked twice in a row. */
export function RecentSenders() {
  const q = useConnectionUsage();
  const recent = useMemo(
    () => (q.data ?? []).filter((r) => r.lastUsedAt).sort((a, b) => Date.parse(b.lastUsedAt!) - Date.parse(a.lastUsedAt!)).slice(0, SHOWN),
    [q.data],
  );

  // A failed load must not look like "no sender has run lately" — that is exactly
  // the signal this card exists to give.
  if (q.isError) return <ProblemError error={q.error} title="Recent senders unavailable" />;
  if (!q.isPending && recent.length === 0) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base"><Radio className="size-4" aria-hidden /> Recently used senders</CardTitle>
        <CardDescription>Spread the load: pick a number further down the list, or a rested one.</CardDescription>
        <CardAction>
          <Button asChild variant="ghost" size="sm"><Link href="/campaigns/senders">All senders <ArrowRight className="size-4" /></Link></Button>
        </CardAction>
      </CardHeader>
      <CardContent>
        {q.isPending ? (
          <div className="space-y-2">{Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-8 w-full" />)}</div>
        ) : (
          <ul className="divide-y">
            {recent.map((r) => (
              <li key={r.connectionId} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
                <Link href={`/connections/${r.connectionId}`} className="font-medium hover:underline">{r.name}</Link>
                <ProviderBadge provider={r.provider} />
                <span className="text-muted-foreground" title={formatDateTime(r.lastUsedAt)}>{formatRelativeFloor(r.lastUsedAt)}</span>
                {r.lastCampaignId ? (
                  <Link href={`/campaigns/${r.lastCampaignId}`} className="ml-auto max-w-56 truncate text-xs text-muted-foreground hover:underline">{r.lastCampaignName}</Link>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
