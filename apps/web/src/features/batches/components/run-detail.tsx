"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ColumnDef } from "@tanstack/react-table";
import { Download, ExternalLink, FileSpreadsheet, Loader2, Megaphone, Shuffle, UploadCloud } from "lucide-react";
import { toast } from "sonner";
import { errorMessage } from "@/lib/api/problem";
import { batchesApi } from "@/features/batches/api";
import { useAllocate, useBatchRun, useExportToSheet, useTmcUpload } from "@/features/batches/hooks";
import { useFollowJob } from "@/features/jobs/use-follow-job";
import { useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/lib/query-keys";
import type { BatchDto } from "@/features/batches/types";
import { downloadBlob } from "@/features/campaigns/api";
import { useConnections } from "@/features/connections/hooks";
import { useHasRole } from "@/components/auth/require-role";
import { PageHeader } from "@/components/page-header";
import { DataTable } from "@/components/data-table";
import { ProblemError } from "@/components/problem-error";
import { StatusBadge } from "@/components/status-badge";
import { StatTile, formatCount } from "@/components/stat-tile";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { BackLink } from "@/components/back-link";
import { formatDateTime } from "@/lib/format/date";
import { useMinutesWithoutChange } from "@/hooks/use-stall";
import { RunStatusBadge } from "./batch-runs-page";
import { CreateCampaignsDialog } from "./create-campaigns-dialog";
import { ExportStateBadge, canExportToSheet, runName } from "./export-state";
import { DataUsed } from "./data-used";
import { ReleaseUnsent, sendingOver } from "./release-unsent";
import { AddPeople } from "./add-people";

const NONE = "__none";
const BATCH_TONE: Record<BatchDto["status"], string> = { ready: "neutral", assigned: "info", campaigned: "success" };

export function RunDetail({ id }: { id: string }) {
  const q = useBatchRun(id);
  const connections = useConnections();
  const allocate = useAllocate();
  const toSheet = useExportToSheet();
  const router = useRouter();
  const canWrite = useHasRole(["admin", "manager"]);
  const [downloading, setDownloading] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const run = q.data;
  const active = useMemo(() => (connections.data ?? []).filter((c) => c.status === "active"), [connections.data]);
  const busy = run?.status === "reserving" || run?.status === "exporting";
  // Rows to tmc campaign_data (14 Oct 2026): one batch to test with, or every batch not yet accepted.
  const qc = useQueryClient();
  const tmc = useTmcUpload();
  const tmcFollow = useFollowJob("Upload to tmc", () => { void qc.invalidateQueries({ queryKey: queryKeys.batches.run(id) }); });
  const uploadToTmc = (batchIds?: string[]) => tmc.mutate({ id, batchIds }, {
    onSuccess: (r) => { toast.message(`Uploading ${r.batches} ${r.batches === 1 ? "batch" : "batches"} to tmc…`); tmcFollow.follow(r.jobId); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const stalledFor = useMinutesWithoutChange(run?.progress.reserved, busy);

  const assign = (batchId: string, connectionId: string | null) => {
    if (!connectionId) return;
    allocate.mutateAsync({ id, body: { strategy: "manual", assignments: [{ batchId, connectionId }] } }).then(() => toast.success("Sender assigned")).catch((e: unknown) => toast.error(errorMessage(e)));
  };
  const roundRobin = () => allocate.mutateAsync({ id, body: { strategy: "round_robin", connectionIds: active.map((c) => c.id) } })
    .then((r) => toast.success(`Allocated ${r.batches.filter((b) => b.connectionId).length} batches across ${active.length} senders`)).catch((e: unknown) => toast.error(errorMessage(e)));
  const exportToSheet = () => toSheet.mutateAsync(id).then(() => toast.success("Writing the batches to the Google Sheet")).catch((e: unknown) => toast.error(errorMessage(e)));
  const download = () => { setDownloading(true); batchesApi.exportCsv(id).then((r) => downloadBlob(r.blob, r.filename)).catch((e: unknown) => toast.error(errorMessage(e))).finally(() => setDownloading(false)); };

  const columns = useMemo<ColumnDef<BatchDto, unknown>[]>(
    () => [
      { id: "label", header: "Batch", enableHiding: false, cell: ({ row }) => <span className="font-medium">{row.original.label}</span> },
      { id: "members", header: "Members", cell: ({ row }) => <span className="tabular-nums">{formatCount(row.original.memberCount)}</span> },
      {
        id: "sender", header: "Assigned sender", size: 260,
        cell: ({ row }) => {
          const b = row.original;
          if (!canWrite || b.campaignId) return b.connectionName ?? <span className="text-muted-foreground">—</span>;
          return (
            <Select value={b.connectionId ?? NONE} onValueChange={(v) => assign(b.id, v === NONE ? null : v)} disabled={allocate.isPending}>
              <SelectTrigger size="sm" className="w-56" aria-label={`Sender for ${b.label}`}><SelectValue placeholder="Unassigned" /></SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE} disabled>Unassigned</SelectItem>
                {(connections.data ?? []).map((c) => <SelectItem key={c.id} value={c.id} disabled={c.status === "error"}>{c.name}{c.status !== "active" ? ` (${c.status})` : ""}</SelectItem>)}
              </SelectContent>
            </Select>
          );
        },
      },
      { id: "campaign", header: "Campaign", cell: ({ row }) => row.original.campaignId ? <Link href={`/campaigns/${row.original.campaignId}`} className="text-primary hover:underline">Open campaign</Link> : <span className="text-muted-foreground">—</span> },
      {
        id: "tmc", header: "tmc", cell: ({ row }) => {
          const b = row.original;
          if (b.tmcError) return <span className="text-destructive text-xs" title={b.tmcError}>Not accepted: {b.tmcError.slice(0, 60)}{b.tmcError.length > 60 ? "…" : ""}</span>;
          if (b.tmcClearedAt) return <span className="text-muted-foreground text-xs" title={`Uploaded ${formatDateTime(b.tmcUploadedAt)}, cleared ${formatDateTime(b.tmcClearedAt)}`}>Cleared from tmc{b.tmcDeleted ? ` (${formatCount(b.tmcDeleted)} rows)` : ""}</span>;
          if (b.tmcUploadedAt) return (
            <span className="text-xs" title={formatDateTime(b.tmcUploadedAt)}>
              {formatCount(b.tmcRows ?? 0)} rows{b.tmcDeleted ? <span className="text-muted-foreground">, {formatCount(b.tmcDeleted)} old replaced</span> : null}{b.tmcSkipped ? <span className="text-muted-foreground">, {b.tmcSkipped} without a name</span> : null}
              {canWrite ? <Button variant="ghost" size="sm" className="ml-1 h-6 px-1.5 text-xs" disabled={tmc.isPending || tmcFollow.following} title="Send this batch to tmc again. With Deleting on in Settings, its old rows on tmc are replaced." onClick={() => uploadToTmc([b.id])}><UploadCloud className="mr-1 size-3" />Again</Button> : null}
            </span>
          );
          return canWrite ? <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" disabled={tmc.isPending || tmcFollow.following} onClick={() => uploadToTmc([b.id])}><UploadCloud className="mr-1 size-3.5" />Upload</Button> : <span className="text-muted-foreground">—</span>;
        },
      },
      { id: "status", header: "Status", cell: ({ row }) => <StatusBadge status={row.original.status} label={row.original.status} className={BATCH_TONE[row.original.status] === "success" ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300" : BATCH_TONE[row.original.status] === "info" ? "bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300" : undefined} /> },
      { id: "createdAt", header: "Created", cell: ({ row }) => formatDateTime(row.original.createdAt) },
    ],
    [canWrite, connections.data, allocate.isPending], // eslint-disable-line react-hooks/exhaustive-deps
  );

  if (q.isError) return <ProblemError error={q.error} />;
  const unassigned = run?.batches.filter((b) => !b.connectionId).length ?? 0;
  const assignable = run?.batches.filter((b) => b.connectionId && !b.campaignId).length ?? 0;

  return (
    <div className="space-y-6">
      <BackLink href="/batches">All runs</BackLink>
      <PageHeader
        title={run ? `Run ${runName(run)}` : "Batch run"}
        description={run ? [`${run.kind} · ${run.labelPrefix ?? "Batch"}-N${run.labelSuffix ? `-${run.labelSuffix}` : ""}`, run.exportTarget === "sheet" ? `Sheet tab ${run.sheetTab ?? run.labelSuffix ?? run.runLabel ?? ""}` : null, `created ${formatDateTime(run.createdAt)}`].filter(Boolean).join(" · ") : undefined}
        meta={run ? <><RunStatusBadge status={run.status} /><ExportStateBadge state={run.exportState} /></> : <Skeleton className="h-5 w-16" />}
        actions={
          <>
            {run?.jobId ? (
              <Button variant="ghost" size="sm" asChild>
                <Link href={`/jobs?job=${run.jobId}`}>Job details</Link>
              </Button>
            ) : null}
            {run?.sheetUrl ? (
              <Button variant="outline" size="sm" asChild>
                <a href={run.sheetUrl} target="_blank" rel="noreferrer"><ExternalLink className="size-4" /> Open Sheet</a>
              </Button>
            ) : null}
            {canWrite && run && canExportToSheet(run) ? (
              <Button variant="outline" size="sm" onClick={exportToSheet} disabled={toSheet.isPending}>
                {toSheet.isPending ? <Loader2 className="size-4 animate-spin" /> : <FileSpreadsheet className="size-4" />} Export to Sheet
              </Button>
            ) : null}
            <Button variant="outline" size="sm" onClick={download} disabled={downloading || !run || busy}>{downloading ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />} Download CSV</Button>
            {canWrite && run && run.batches.some((b) => !b.tmcUploadedAt) ? (
              <Button variant="outline" size="sm" disabled={busy || tmc.isPending || tmcFollow.following} onClick={() => uploadToTmc(run.batches.filter((b) => !b.tmcUploadedAt).map((b) => b.id))}>
                {tmc.isPending || tmcFollow.following ? <Loader2 className="size-4 animate-spin" /> : <UploadCloud className="size-4" />} Upload to tmc ({run.batches.filter((b) => !b.tmcUploadedAt).length})
              </Button>
            ) : null}
            {canWrite ? <Button variant="outline" size="sm" onClick={roundRobin} disabled={!run || busy || allocate.isPending || active.length === 0 || unassigned === 0}><Shuffle className="size-4" /> Allocate senders</Button> : null}
            {canWrite ? <Button size="sm" onClick={() => setCreateOpen(true)} disabled={!run || busy || assignable === 0}><Megaphone className="size-4" /> Create campaigns</Button> : null}
          </>
        }
      />
      {run?.status === "failed" && run.error ? <ProblemError error={new Error(run.error)} title="Run failed" /> : null}
      {run?.exportState === "failed" ? (
        <ProblemError error={new Error(`${run.error ?? "The Google Sheet did not accept the rows."} Use Export to Sheet to try again. If it fails again, tell the CRM team.`)} title="The batches were not written to the Google Sheet" />
      ) : null}
      {run?.exportState === "not_exported" ? (
        <ProblemError error={new Error("This run was meant to go to the Google Sheet, but it was never written, often because the server restarted. Use Export to Sheet to write it now.")} title="The Google Sheet was not written" />
      ) : null}
      {stalledFor >= 5 ? (
        <ProblemError
          error={new Error(`No progress for ${stalledFor} minutes. The server may have restarted and stopped this run. Open the job details to check; if it failed, tell the CRM team before starting the run again.`)}
          title="This run seems to have stopped"
        />
      ) : null}
      {connections.isError ? <ProblemError error={connections.error} title="Senders couldn't be loaded, so they can't be assigned right now" /> : null}
      <div className="grid gap-4 sm:grid-cols-3">
        <StatTile label="Reserved" loading={!run} value={formatCount(run?.progress.reserved)} hint={run?.progress.requested !== null && run?.progress.requested !== undefined ? `of ${formatCount(run.progress.requested)} requested` : "imported"} />
        <StatTile label="Batches" loading={!run} value={formatCount(run?.progress.batchCount)} hint={run ? `${unassigned} unassigned` : undefined} />
        <StatTile label="Progress" loading={!run} value={`${run?.progress.percent ?? 0}%`} hint={busy ? "Reserving contacts…" : run?.status === "failed" ? "Run failed" : "Reservation complete"} />
      </div>
      {run ? <Progress value={run.progress.percent} className="h-1.5" aria-label="Reservation progress" /> : null}
      {run && !busy && canWrite && sendingOver(run.createdAt) ? <ReleaseUnsent runId={run.id} /> : null}
      {run && !busy && canWrite && (run.status === "exported" || run.status === "ready") ? <AddPeople runId={run.id} lastLabel={run.batches.at(-1)?.label ?? null} /> : null}
      {run && active.length === 0 && canWrite && connections.isSuccess ? <p className="text-sm text-muted-foreground">No active connections available for round-robin allocation. <Link href="/connections" className="text-primary underline">Manage connections</Link>.</p> : null}
      <DataTable
        columns={columns}
        data={run?.batches ?? []}
        isLoading={!run}
        getRowId={(b) => b.id}
        stickyHeader
        maxHeight="26rem"
        emptyTitle={busy ? "Reserving contacts…" : "No batches"}
        emptyDescription={busy ? "Batches appear as the worker reserves contacts." : "This run has no batches."}
        toolbar={run ? <Badge variant="secondary">{run.batches.length} batches · scroll inside the list to see them all</Badge> : null}
      />
      {run ? <DataUsed runId={run.id} live={busy} /> : null}
      {run ? <CreateCampaignsDialog runId={run.id} batches={run.batches} open={createOpen} onOpenChange={setCreateOpen} onCreated={() => router.push("/campaigns")} /> : null}
    </div>
  );
}
