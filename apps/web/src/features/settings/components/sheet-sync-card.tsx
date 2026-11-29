"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertCircle, CheckCircle2, Loader2, RefreshCw, Sheet, UserPlus } from "lucide-react";
import { api, unwrap } from "@/lib/api/client";
import type { JobDto } from "@/lib/api/dto";
import { errorMessage } from "@/lib/api/problem";
import { formatDateTime, formatRelative } from "@/lib/format/date";
import { formatCount } from "@/components/stat-tile";
import { jobsApi } from "@/features/jobs/api";
import { firstLine } from "@/features/jobs/labels";
import { ProblemError } from "@/components/problem-error";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { AddMissingPeopleDialog } from "./add-missing-people-dialog";
import { SyncDatesDialog } from "./sync-dates-dialog";

interface Source {
  id: string;
  kind: "history" | "suppressions" | "payments" | "senders";
  label: string;
  spreadsheetId: string;
  tab: string | null;
  lastSyncedAt: string | null;
  lastResult: Record<string, unknown> | null;
}

const KIND_LABEL: Record<Source["kind"], string> = {
  history: "Campaign dates",
  suppressions: "Unsubscribers",
  payments: "Payments",
  senders: "WABA senders",
};

/** What each kind of import reports, said the way an operator would say it. */
function summarise(kind: Source["kind"], result: Record<string, unknown> | null): string | null {
  if (!result) return null;
  const n = (k: string) => Number(result[k] ?? 0);
  if (kind === "history") return `${formatCount(n("written"))} new ${n("written") === 1 ? "send" : "sends"} across ${formatCount(n("tabs"))} ${n("tabs") === 1 ? "date" : "dates"}`;
  if (kind === "suppressions") return `${formatCount(n("suppressionsAdded"))} new unsubscribers`;
  if (kind === "senders") return `${formatCount(n("batches"))} batches on ${formatCount(n("wabaNumbers"))} WABA numbers, ${formatCount(n("ratingsCaptured"))} ratings captured${n("noRating") ? `, ${formatCount(n("noRating"))} without a rating in WABA Using` : ""}${n("tooLateForRating") ? `, ${formatCount(n("tooLateForRating"))} sent over a day ago (rating not captured)` : ""}${n("skippedRows") ? `. ${formatCount(n("skippedRows"))} rows skipped: ${((result["skipped"] as string[] | undefined) ?? []).slice(0, 3).join("; ")}` : ""}`;
  return `${formatCount(n("imported"))} payments read, ${formatCount(n("skipped"))} skipped`;
}

const sheetUrl = (id: string) => `https://docs.google.com/spreadsheets/d/${id}`;
const isActive = (j: JobDto) => j.status === "queued" || j.status === "running";
const sourcesOf = (j: JobDto) => ((j.params as { sourceIds?: string[] }).sourceIds ?? []);
const tabsOf = (j: JobDto) => ((j.params as { tabs?: string[] }).tabs ?? null);

/**
 * Re-reads the campaign sheets on demand. Each sheet syncs on its own: Unsubscribers can run while a
 * dates sheet is still reading. A dates sheet asks which dates to read first. Imports are idempotent.
 */
export function SheetSyncCard() {
  const qc = useQueryClient();
  const [addingFrom, setAddingFrom] = useState<Source | null>(null);
  const [pickingFor, setPickingFor] = useState<Source | null>(null);

  const sources = useQuery({
    queryKey: ["sheet-sync", "sources"],
    queryFn: () => unwrap(api.GET("/v1/sheet-sync/sources")) as Promise<{ sources: Source[] }>,
  });

  /** Recent syncs by anyone: which sheets are syncing now, and how each sheet's last sync went. */
  const recent = useQuery({
    queryKey: ["sheet-sync", "jobs"],
    queryFn: () => jobsApi.list({ type: "sheets.sync", limit: 20 }),
    refetchInterval: (q) => (q.state.data?.data.some(isActive) ? 3000 : false),
  });
  const jobs = useMemo(() => recent.data?.data ?? [], [recent.data]);
  const rows = sources.data?.sources ?? [];
  const labelOf = (id: string) => rows.find((r) => r.id === id)?.label ?? id;

  // A sync that was running and is not any more: say how it ended, and refresh the counts.
  const seenActive = useRef<Set<string>>(new Set());
  useEffect(() => {
    for (const j of jobs) {
      if (isActive(j)) { seenActive.current.add(j.id); continue; }
      if (!seenActive.current.has(j.id)) continue;
      seenActive.current.delete(j.id);
      const what = sourcesOf(j).length > 1 ? "All sheets" : `"${labelOf(sourcesOf(j)[0] ?? "")}"`;
      if (j.status === "succeeded") toast.success(`${what} synced`);
      else if (j.status === "failed") toast.error(`${what}: the sync failed`, { description: firstLine(j.error) ?? undefined });
      else toast.warning(`${what}: the sync was cancelled`);
      void qc.invalidateQueries({ queryKey: ["sheet-sync", "sources"] });
      void qc.invalidateQueries({ queryKey: ["sheet-sync", "tabs"] });
      void qc.invalidateQueries({ queryKey: ["contacts"] });
    }
    // labelOf only reads the source list; the effect follows the job list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobs, qc]);

  const runningFor = (id: string) => jobs.find((j) => isActive(j) && sourcesOf(j).includes(id)) ?? null;
  const lastFor = (id: string) => jobs.find((j) => sourcesOf(j).includes(id)) ?? null;
  const anyRunning = jobs.some(isActive);

  // the owner (13 Oct 2026): payments, unsubscribers and WABA senders sync by themselves every hour.
  const auto = useQuery({ queryKey: ["sheet-sync", "auto"], queryFn: () => unwrap(api.GET("/v1/sheet-sync/auto")) });
  const setAuto = useMutation({
    mutationFn: (enabled: boolean) => unwrap(api.PUT("/v1/sheet-sync/auto", { body: { enabled } })),
    onSuccess: (a) => { qc.setQueryData(["sheet-sync", "auto"], a); toast.success(a.enabled ? "Hourly sync on." : "Hourly sync off."); },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const run = useMutation({
    mutationFn: (v: { sourceId?: string; tabs?: string[] }) =>
      unwrap(api.POST("/v1/sheet-sync/run", { body: v })) as Promise<{ jobId: string }>,
    onSuccess: (r) => { seenActive.current.add(r.jobId); void qc.invalidateQueries({ queryKey: ["sheet-sync", "jobs"] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const starting = (id: string | "all") => run.isPending && (run.variables?.sourceId ?? "all") === id;

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <Sheet className="size-5 text-emerald-700 dark:text-emerald-400" aria-hidden />
              <CardTitle>Campaign sheets</CardTitle>
            </div>
            <CardDescription>
              Reads your Google Sheets again and brings in what is new: the dates you pick, fresh unsubscribers,
              payments not seen before. Each sheet syncs on its own, and nothing is duplicated.
            </CardDescription>
          </div>
          <Button size="sm" onClick={() => run.mutate({})} disabled={anyRunning || run.isPending || !rows.length}
            title={anyRunning ? "Sync all waits until the sheets syncing now have finished" : "Reads every sheet, every date"}>
            {starting("all") ? <Loader2 className="mr-2 size-4 animate-spin" /> : <RefreshCw className="mr-2 size-4" />}
            Sync all
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {auto.data ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm">
            <span>
              <strong>Every hour at :05</strong>, Payments, Unsubscribers and WABA senders sync by themselves.{" "}
              {auto.data.lastRun
                ? auto.data.lastRun.error
                  ? <span className="text-destructive">Last run {formatDateTime(auto.data.lastRun.at)} failed: {auto.data.lastRun.error}</span>
                  : <span className="text-muted-foreground">Last run {formatDateTime(auto.data.lastRun.at)}: {auto.data.lastRun.queued.length ? `queued ${auto.data.lastRun.queued.join(", ")}` : "nothing to queue"}{auto.data.lastRun.skipped.length ? `; ${auto.data.lastRun.skipped.join(", ")} already syncing` : ""}.</span>
                : <span className="text-muted-foreground">Not run yet.</span>}
            </span>
            <label className="flex items-center gap-2"><Switch checked={auto.data.enabled} disabled={setAuto.isPending} onCheckedChange={(on) => setAuto.mutate(on)} aria-label="Hourly sync on or off" />{auto.data.enabled ? "On" : "Off"}</label>
          </div>
        ) : null}
        {auto.isError ? <ProblemError error={auto.error} title="Couldn't read the hourly sync setting" compact /> : null}
        {sources.isPending ? <Skeleton className="h-24 w-full" /> : null}
        {sources.isError ? <ProblemError error={sources.error} /> : null}
        {recent.isError ? <ProblemError error={recent.error} title="Couldn't check which sheets are syncing. Look on the Jobs page." compact /> : null}
        {sources.data && !rows.length ? (
          <p className="text-muted-foreground text-sm">No sheets configured yet.</p>
        ) : null}

        {rows.map((s) => {
          const active = runningFor(s.id);
          const last = lastFor(s.id);
          const failed = !active && last?.status === "failed" ? last : null;
          const busy = active !== null || starting(s.id);
          const activeTabs = active ? tabsOf(active) : null;
          return (
            <div key={s.id} className="space-y-2 rounded-md border p-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                    <a href={sheetUrl(s.spreadsheetId)} target="_blank" rel="noreferrer" className="underline">{s.label}</a>
                    <Badge variant="secondary">{KIND_LABEL[s.kind]}</Badge>
                    {s.tab ? <span className="text-muted-foreground font-mono text-xs">{s.tab}</span> : null}
                  </p>
                  <p className="text-muted-foreground text-xs">
                    {active ? (
                      <span className="inline-flex items-center gap-1.5">
                        <Loader2 className="size-3 animate-spin" aria-hidden />
                        {sourcesOf(active).length > 1 ? "Syncing as part of Sync all" : activeTabs ? `Syncing ${activeTabs.length} ${activeTabs.length === 1 ? "date" : "dates"}${active.processed ? `, ${active.processed} done` : ""}` : "Syncing"}
                        {" "}· started {formatRelative(active.startedAt ?? active.createdAt)}
                      </span>
                    ) : s.lastSyncedAt ? (
                      <span title={formatDateTime(s.lastSyncedAt)}>
                        <CheckCircle2 className="mr-1 inline size-3 text-emerald-600" aria-hidden />
                        Synced {formatRelative(s.lastSyncedAt)}
                        {summarise(s.kind, s.lastResult) ? ` — ${summarise(s.kind, s.lastResult)}` : ""}
                      </span>
                    ) : (
                      "Never synced from here"
                    )}
                  </p>
                </div>
                <div className="flex gap-2">
                  {s.kind === "senders" ? (
                    <Button variant="ghost" size="sm" asChild><Link href="/campaigns/sender-log">Sender log</Link></Button>
                  ) : null}
                  {s.kind === "history" ? (
                    <Button variant="outline" size="sm" onClick={() => setAddingFrom(s)} disabled={busy}>
                      <UserPlus className="mr-2 size-4" />Add missing people
                    </Button>
                  ) : null}
                  <Button variant="outline" size="sm" disabled={busy}
                    onClick={() => (s.kind === "history" ? setPickingFor(s) : run.mutate({ sourceId: s.id }))}>
                    {busy ? <Loader2 className="mr-2 size-4 animate-spin" /> : <RefreshCw className="mr-2 size-4" />}
                    {busy ? "Syncing…" : s.kind === "history" ? "Sync dates…" : "Sync"}
                  </Button>
                </div>
              </div>
              {failed ? (
                <p role="alert" className="flex items-start gap-1.5 text-sm text-destructive">
                  <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
                  <span>
                    The last sync of this sheet failed {formatRelative(failed.finishedAt ?? failed.createdAt)}
                    {firstLine(failed.error) ? `: ${firstLine(failed.error)}` : "."}{" "}
                    <Link href={`/jobs?job=${failed.id}`} className="underline">Job details</Link>
                  </span>
                </p>
              ) : null}
            </div>
          );
        })}
        {addingFrom ? <AddMissingPeopleDialog source={addingFrom} open onOpenChange={(o) => { if (!o) setAddingFrom(null); }} /> : null}
        {pickingFor ? (
          <SyncDatesDialog source={pickingFor} open onOpenChange={(o) => { if (!o) setPickingFor(null); }}
            onSync={(tabs) => run.mutateAsync({ sourceId: pickingFor.id, tabs })} />
        ) : null}
      </CardContent>
    </Card>
  );
}
