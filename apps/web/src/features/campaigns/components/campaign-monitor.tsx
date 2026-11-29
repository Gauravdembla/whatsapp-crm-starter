"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Radio, WifiOff } from "lucide-react";
import { queryKeys } from "@/lib/query-keys";
import { useCampaign, useRecipients } from "@/features/campaigns/hooks";
import { ACTIVE_CAMPAIGN_STATUSES, type CampaignDto, type CampaignStats, type StatsSnapshot } from "@/features/campaigns/types";
import { useConnection } from "@/features/connections/hooks";
import { useEventStream } from "@/components/sse/use-event-stream";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { ProblemError } from "@/components/problem-error";
import { formatCount } from "@/components/stat-tile";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import { BackLink } from "@/components/back-link";
import { formatDateTime, formatDuration, formatRelative } from "@/lib/format/date";
import { formatPhone } from "@/lib/format/phone";
import { StatsTiles } from "./stats-tiles";
import { CampaignActions } from "./campaign-actions";
import { TestSendDialog } from "./test-send-dialog";
import { RecipientsTable } from "./recipients-table";
import { describeSendError } from "../send-errors";

/**
 * Recipients the sender is finished with. `sent`/`delivered`/`read` are cumulative
 * lifecycle stages of the *same* recipient, not disjoint buckets, so adding them up
 * double-counts — a fully-read campaign used to report 200%+ processed. Everything
 * that is not still waiting (`queued`) or in flight (`sending`) is done.
 */
const done = (s: CampaignStats) => Math.max(0, s.total - s.queued - s.sending);

function eta(remaining: number, ratePerSec: number | undefined) {
  if (!ratePerSec || remaining <= 0) return null;
  const secs = Math.ceil(remaining / ratePerSec);
  if (secs < 60) return `${secs}s`;
  const m = Math.floor(secs / 60);
  return m < 60 ? `${m}m ${secs % 60}s` : `${Math.floor(m / 60)}h ${m % 60}m`;
}

/** Stats come from the SSE stream while the campaign is live; the query cache is updated so other views agree. */
function useLiveStats(c: CampaignDto | undefined) {
  const qc = useQueryClient();
  const [live, setLive] = useState<StatsSnapshot | null>(null);
  const shouldStream = Boolean(c && (ACTIVE_CAMPAIGN_STATUSES.includes(c.status) || c.status === "paused" || c.status === "scheduled"));
  const onMessage = useCallback((_event: string, snap: StatsSnapshot) => {
    setLive(snap);
    if (c && snap.status !== c.status) void qc.invalidateQueries({ queryKey: queryKeys.campaigns.detail(c.id) });
  }, [c, qc]);
  const state = useEventStream<StatsSnapshot>(c ? `/v1/campaigns/${c.id}/events` : null, { onMessage, enabled: shouldStream });
  useEffect(() => {
    if (state === "ended" && c) void qc.invalidateQueries({ queryKey: queryKeys.campaigns.detail(c.id) });
    // Once the stream is gone its last snapshot only goes stale; the polled campaign is the truth.
    if (state !== "open") setLive(null);
  }, [state, c, qc]);
  return { stats: live?.stats ?? c?.stats, status: live?.status ?? c?.status, streamState: state, polling: shouldStream && state === "reconnecting" };
}

function RecentFailures({ campaignId, poll }: { campaignId: string; poll: boolean }) {
  const q = useRecipients(campaignId, { status: "failed", limit: 5 }, { poll });
  const rows = q.data?.pages[0]?.data ?? [];
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle>Recent failures</CardTitle>
        <Button variant="ghost" size="sm" asChild><Link href={`/campaigns/${campaignId}/report`}>Full report</Link></Button>
      </CardHeader>
      <CardContent>
        {q.isPending ? <div className="space-y-2">{Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-8 w-full" />)}</div>
          : q.isError ? <ProblemError error={q.error} compact />
          : rows.length === 0 ? <p className="py-4 text-center text-sm text-muted-foreground">No failures so far.</p>
          : (
            <ul className="divide-y text-sm">
              {rows.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-3 py-2">
                  <div className="min-w-0">
                    <p className="tabular-nums">{formatPhone(r.phoneE164)}</p>
                    <p className="line-clamp-2 text-xs text-destructive" title={[r.errorCode, r.errorTitle, r.errorDetail].filter((x) => x !== null && x !== undefined).join(" · ")}>{describeSendError(r.errorCode, r.errorTitle, r.errorDetail) ?? "No reason recorded"}</p>
                  </div>
                  <span className="shrink-0 text-xs text-muted-foreground">{formatRelative(r.failedAt)}</span>
                </li>
              ))}
            </ul>
          )}
      </CardContent>
    </Card>
  );
}

export function CampaignMonitor({ id }: { id: string }) {
  const q = useCampaign(id, { poll: true });
  const router = useRouter();
  const c = q.data;
  const { stats, status, streamState, polling } = useLiveStats(c);
  const conn = useConnection(c?.connectionId ?? null);
  const isLive = Boolean(status && (ACTIVE_CAMPAIGN_STATUSES.includes(status as CampaignDto["status"]) || status === "paused"));
  const processed = stats ? done(stats) : 0;
  const remaining = stats ? Math.max(0, stats.total - processed) : 0;
  const pct = stats && stats.total ? Math.round((processed / stats.total) * 100) : status === "completed" ? 100 : 0;
  const etaText = useMemo(() => (status === "running" ? eta(remaining, conn.data?.ratePerSec) : null), [status, remaining, conn.data?.ratePerSec]);

  if (q.isError) return <ProblemError error={q.error} />;

  return (
    <div className="space-y-6">
      <BackLink href="/campaigns">All campaigns</BackLink>
      <PageHeader
        title={c?.name ?? "Campaign"}
        description={c ? `${c.templateName ?? "No template"} · ${c.connectionName ?? "No connection"} · created ${formatDateTime(c.createdAt)}` : undefined}
        meta={
          c ? (
            <>
              <StatusBadge status={status ?? c.status} kind="campaign" />
              {streamState === "open" ? <Badge variant="outline" className="gap-1 text-emerald-700 dark:text-emerald-300"><Radio className="size-3" /> live</Badge> : polling ? <Badge variant="outline" className="gap-1 text-amber-700 dark:text-amber-300" title="The live connection to the server dropped. The page refreshes the numbers every few seconds and reconnects on its own."><WifiOff className="size-3" /> Live updates lost — refreshing every 5 s</Badge> : null}
            </>
          ) : <Skeleton className="h-5 w-16" />
        }
        actions={
          <>
            {c ? <TestSendDialog campaignId={c.id} /> : null}
            {c ? <CampaignActions campaign={{ ...c, status: (status as CampaignDto["status"]) ?? c.status }} variant="bar" afterDelete={() => router.push("/campaigns")} /> : null}
          </>
        }
      />

      {c?.pauseReason ? (
        <div className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <div><p className="font-medium">Paused: {c.pauseReason}</p><p className="text-xs opacity-80">Fix the cause (usually the connection), then resume.</p></div>
        </div>
      ) : null}

      <StatsTiles stats={stats} loading={!c} />

      <Card>
        <CardContent className="space-y-2 pt-6">
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span className="text-muted-foreground">{formatCount(processed)} of {formatCount(stats?.total)} processed{stats?.sending ? ` · ${formatCount(stats.sending)} in flight` : ""}</span>
            <span className="tabular-nums">
              {pct}%{etaText ? <span className="ml-2 text-muted-foreground">· ETA {etaText} at {conn.data?.ratePerSec} msg/s</span> : null}
            </span>
          </div>
          <Progress value={pct} aria-label="Campaign progress" />
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 pt-2 text-xs text-muted-foreground sm:grid-cols-4">
            <div><dt>Scheduled</dt><dd className="text-foreground">{c?.scheduleType === "scheduled" ? formatDateTime(c.scheduledAt) : "Immediate"}</dd></div>
            <div><dt>Started</dt><dd className="text-foreground">{formatDateTime(c?.startedAt)}</dd></div>
            <div><dt>Completed</dt><dd className="text-foreground">{formatDateTime(c?.completedAt)}</dd></div>
            <div><dt>Duration</dt><dd className="text-foreground">{c?.startedAt ? formatDuration(c.startedAt, c.completedAt ?? undefined) : "—"}</dd></div>
          </dl>
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-3 lg:col-span-2">
          <h2 className="text-lg font-semibold">Recipients</h2>
          <RecipientsTable campaignId={id} poll={isLive} />
        </div>
        <RecentFailures campaignId={id} poll={isLive} />
      </div>
    </div>
  );
}
