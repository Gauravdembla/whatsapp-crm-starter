"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ColumnDef } from "@tanstack/react-table";
import { Layers, Plus, Upload } from "lucide-react";
import { useBatchRuns } from "@/features/batches/hooks";
import type { RunDto } from "@/features/batches/types";
import { useHasRole } from "@/components/auth/require-role";
import { PageHeader } from "@/components/page-header";
import { DataTable } from "@/components/data-table";
import { EmptyState } from "@/components/empty-state";
import { formatCount } from "@/components/stat-tile";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatDateTime, formatRelative } from "@/lib/format/date";
import { cn } from "@/lib/utils";
import { NewRunDialog } from "./new-run-dialog";
import { ImportBatchesDialog } from "./import-batches-dialog";
import { ExportStateBadge, runName } from "./export-state";

const RUN_TONE: Record<RunDto["status"], string> = {
  reserving: "bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300",
  ready: "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300",
  exporting: "bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300",
  exported: "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300",
  failed: "bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-300",
};

export function RunStatusBadge({ status }: { status: RunDto["status"] }) {
  const live = status === "reserving" || status === "exporting";
  return (
    <Badge variant="outline" className={cn("gap-1.5 border-transparent font-medium capitalize", RUN_TONE[status])}>
      {live ? <span className="relative flex size-1.5"><span className="absolute inline-flex size-full animate-ping rounded-full bg-current opacity-60" /><span className="relative inline-flex size-1.5 rounded-full bg-current" /></span> : null}
      {status}
    </Badge>
  );
}

export function BatchRunsPage() {
  const q = useBatchRuns();
  const router = useRouter();
  const canWrite = useHasRole(["admin", "manager"]);
  const [newOpen, setNewOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const rows = useMemo(() => q.data?.pages.flatMap((p) => p.data) ?? [], [q.data]);
  const pageInfo = q.data?.pages.at(-1)?.pageInfo;

  const columns = useMemo<ColumnDef<RunDto, unknown>[]>(
    () => [
      {
        id: "label", header: "Run", enableHiding: false,
        cell: ({ row }) => (
          <div>
            <Link href={`/batches/${row.original.id}`} className="font-medium hover:underline" onClick={(e) => e.stopPropagation()}>{runName(row.original)}</Link>
            <p className="text-xs text-muted-foreground">{row.original.labelPrefix ?? "Batch"}-N{row.original.labelSuffix ? `-${row.original.labelSuffix}` : ""} · run at {formatDateTime(row.original.createdAt)}</p>
          </div>
        ),
      },
      { id: "kind", header: "Kind", cell: ({ row }) => <Badge variant="secondary" className="capitalize">{row.original.kind}</Badge> },
      {
        id: "status",
        header: "Status",
        cell: ({ row }) => (
          <div className="max-w-xs space-y-0.5">
            <RunStatusBadge status={row.original.status} />
            {row.original.error ? <p className="line-clamp-2 text-xs whitespace-normal text-destructive" title={row.original.error}>{row.original.error}</p> : null}
          </div>
        ),
      },
      {
        id: "counts", header: "Reserved / requested",
        cell: ({ row }) => <span className="tabular-nums">{formatCount(row.original.reservedCount)}{row.original.requestedCount !== null ? ` / ${formatCount(row.original.requestedCount)}` : ""}</span>,
      },
      { id: "batches", header: "Batches", cell: ({ row }) => <span className="tabular-nums">{row.original.batchSize ? Math.ceil(row.original.reservedCount / row.original.batchSize) : "—"} × {formatCount(row.original.batchSize)}</span> },
      { id: "export", header: "Sheet", cell: ({ row }) => <ExportStateBadge state={row.original.exportState} /> },
      { id: "createdAt", header: "Created", cell: ({ row }) => <span title={formatDateTime(row.original.createdAt)}>{formatRelative(row.original.createdAt)}</span> },
    ],
    [],
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Batches"
        description="Daily runs that reserve fresh contacts into sender-sized batches. Reserving runs refresh every 3 seconds."
        actions={
          canWrite ? (
            <>
              <Button variant="outline" size="sm" onClick={() => setImportOpen(true)}><Upload className="size-4" /> Import CSV</Button>
              <Button size="sm" onClick={() => setNewOpen(true)}><Plus className="size-4" /> New run</Button>
            </>
          ) : null
        }
      />
      <DataTable
        error={q.error}
        onRetry={() => void q.refetch()}
        columns={columns}
        data={rows}
        isLoading={q.isPending}
        pageInfo={pageInfo}
        onNext={() => q.fetchNextPage()}
        isFetchingMore={q.isFetchingNextPage}
        getRowId={(r) => r.id}
        onRowClick={(r) => router.push(`/batches/${r.id}`)}
        emptyState={
          <EmptyState
            icon={Layers}
            title="No batch runs yet"
            description="Start a run to reserve fresh contacts into batches, or import batches from a CSV."
            action={canWrite ? <Button onClick={() => setNewOpen(true)}><Plus className="size-4" /> New run</Button> : undefined}
            className="border-0"
          />
        }
      />
      <NewRunDialog open={newOpen} onOpenChange={setNewOpen} />
      <ImportBatchesDialog open={importOpen} onOpenChange={setImportOpen} />
    </div>
  );
}
