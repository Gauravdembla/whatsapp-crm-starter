"use client";

import Link from "next/link";
import { useMemo } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Pause, Play } from "lucide-react";
import { toast } from "sonner";
import type { SheetImportDto } from "@/lib/api/dto";
import { errorMessage } from "@/lib/api/problem";
import { formatDateTime, formatRelative } from "@/lib/format/date";
import { BackLink } from "@/components/back-link";
import { DataTable } from "@/components/data-table";
import { PageHeader } from "@/components/page-header";
import { ProblemError } from "@/components/problem-error";
import { StatusBadge } from "@/components/status-badge";
import { formatCount } from "@/components/stat-tile";
import { Button } from "@/components/ui/button";
import { IMPORT_JOB_STATUS, importStatusLabel } from "@/features/imports/status";
import { useCancelImport, usePauseQueue, useQueueList, useQueueSheets, useQueueState } from "../hooks";

/** A short badge plus what the queue is doing to a tab, in words a person acts on. */
function stateOf(i: SheetImportDto): { badge: string; detail: string | null } {
  switch (i.status) {
    case "reading": return { badge: i.queuePosition ? "Waiting" : "Reading", detail: i.queuePosition ? `${formatCount(i.queuePosition)} ahead of it` : "reading the tab from Google" };
    case "uploaded": return { badge: "Needs you", detail: "map the columns" };
    case "mapped": return { badge: "Needs you", detail: "mapped, not checked yet" };
    case "checking": return { badge: "Checking", detail: "checking every row against the CRM" };
    case "checked": return { badge: "Needs you", detail: `${formatCount(i.checkCounts?.["insert"] ?? 0)} new leads ready to import` };
    default: return { badge: importStatusLabel(i.status), detail: null };
  }
}

const waitingForPerson = (i: SheetImportDto) => i.status === "uploaded" || i.status === "mapped" || i.status === "checked";

export function QueuePage() {
  const state = useQueueState();
  const pause = usePauseQueue();
  const active = useQueueList(true);
  const done = useQueueList(false);
  const dequeue = useCancelImport();
  const requeue = useQueueSheets();
  const activeRows = useMemo(() => active.data?.pages.flatMap((p) => p.data) ?? [], [active.data]);
  const doneRows = useMemo(() => done.data?.pages.flatMap((p) => p.data) ?? [], [done.data]);

  const columns = useMemo<ColumnDef<SheetImportDto, unknown>[]>(
    () => [
      { id: "sheet", header: "Sheet / tab", enableHiding: false, cell: ({ row }) => <Link href={`/data-import/imports/${row.original.id}`} className="font-medium hover:underline">{row.original.sourceLabel ?? "Sheet"} / {row.original.sheetTab}</Link> },
      { id: "rows", header: "Rows", cell: ({ row }) => <span className="tabular-nums">{row.original.fromRow && row.original.toRow && row.original.toRow >= row.original.fromRow ? `${formatCount(row.original.fromRow)}–${formatCount(row.original.toRow)}` : row.original.status === "reading" ? "—" : "none"}</span> },
      {
        id: "state", header: "State", cell: ({ row }) => {
          const { badge, detail } = stateOf(row.original);
          return (
            <span className="inline-flex flex-wrap items-center gap-2">
              <StatusBadge status={IMPORT_JOB_STATUS[row.original.status]} kind="job" label={badge} className={waitingForPerson(row.original) ? "bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-300" : undefined} />
              {detail ? <span className="text-xs text-muted-foreground">{detail}</span> : null}
            </span>
          );
        },
      },
      { id: "result", header: "Result", cell: ({ row }) => (row.original.inserted ? `${formatCount(row.original.inserted)} added` : row.original.error ? <span className="text-destructive">{row.original.error}</span> : "") },
      { id: "when", header: "Queued", cell: ({ row }) => <span title={formatDateTime(row.original.createdAt)}>{formatRelative(row.original.createdAt)}</span> },
      {
        id: "actions", header: "", cell: ({ row }) => {
          const i = row.original;
          return (
            <div className="flex justify-end gap-1">
              {waitingForPerson(i) ? <Button size="sm" asChild><Link href={`/data-import/imports/${i.id}`}>Review</Link></Button> : null}
              {["reading", "uploaded", "mapped", "checking", "checked", "queued"].includes(i.status) ? <Button size="sm" variant="ghost" onClick={() => dequeue.mutateAsync(i.id).then(() => toast.success("Cancelled. Nothing was imported.")).catch((e: unknown) => toast.error(errorMessage(e)))} disabled={dequeue.isPending}>Cancel</Button> : null}
              {(i.status === "failed" || i.status === "cancelled") && i.sheetSourceId && i.sheetTab ? (
                <Button size="sm" variant="outline" onClick={() => requeue.mutateAsync({ items: [{ sourceId: i.sheetSourceId!, tab: i.sheetTab! }], sourceIds: [], autoApply: i.autoApply }).then(() => toast.success("Queued again")).catch((e: unknown) => toast.error(errorMessage(e)))} disabled={requeue.isPending}>Retry</Button>
              ) : null}
            </div>
          );
        },
      },
    ],
    [dequeue, requeue],
  );

  const s = state.data;
  return (
    <div className="space-y-6">
      <BackLink href="/data-import">All sheets</BackLink>
      <PageHeader
        title="Import queue"
        description="Tabs are read and checked one after another. A tab that needs you is marked in amber; open it to map or to import."
        meta={s ? <span className="text-sm text-muted-foreground">{formatCount(s.waiting)} waiting · {formatCount(s.running)} running{s.paused ? " · paused" : ""}</span> : null}
        actions={
          <Button variant={s?.paused ? "default" : "outline"} size="sm" onClick={() => pause.mutateAsync(!s?.paused).then((r) => toast.success(r.paused ? "Queue paused: nothing new is read until you resume" : "Queue resumed")).catch((e: unknown) => toast.error(errorMessage(e)))} disabled={pause.isPending || !s}>
            {s?.paused ? <><Play className="size-4" aria-hidden /> Resume queue</> : <><Pause className="size-4" aria-hidden /> Pause queue</>}
          </Button>
        }
      />
      {state.isError ? <ProblemError error={state.error} compact /> : null}
      <section className="space-y-2">
        <h2 className="text-sm font-medium">In the queue</h2>
        <DataTable columns={columns} data={activeRows} isLoading={active.isPending} error={active.error} onRetry={() => void active.refetch()} pageInfo={active.data?.pages.at(-1)?.pageInfo} onNext={() => void active.fetchNextPage()} getRowId={(r) => r.id} emptyTitle="Nothing in the queue" emptyDescription="Pick tabs on a sheet's page and press Read & check." />
      </section>
      <section className="space-y-2">
        <h2 className="text-sm font-medium">Finished</h2>
        <DataTable columns={columns} data={doneRows} isLoading={done.isPending} error={done.error} onRetry={() => void done.refetch()} pageInfo={done.data?.pages.at(-1)?.pageInfo} onNext={() => void done.fetchNextPage()} getRowId={(r) => r.id} emptyTitle="No finished imports yet" />
      </section>
    </div>
  );
}
