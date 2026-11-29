"use client";

import { useMemo } from "react";
import Link from "next/link";
import type { ColumnDef } from "@tanstack/react-table";
import { Download, Loader2, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import type { ExportDto } from "@/lib/api/dto";
import { errorMessage } from "@/lib/api/problem";
import { formatDateTime, formatRelative } from "@/lib/format/date";
import { useDownloadExport, useExportsList } from "@/features/exports/hooks";
import { PageHeader } from "@/components/page-header";
import { DataTable } from "@/components/data-table";
import { StatusBadge } from "@/components/status-badge";
import { EmptyState } from "@/components/empty-state";
import { formatCount } from "@/components/stat-tile";
import { Button } from "@/components/ui/button";

function DownloadButton({ e }: { e: ExportDto }) {
  const dl = useDownloadExport();
  if (!e.ready || e.expired) return null;
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={dl.isPending}
      onClick={(ev) => {
        ev.stopPropagation();
        dl.mutateAsync({ id: e.id, fileName: e.filename }).catch((err: unknown) => toast.error(errorMessage(err)));
      }}
    >
      {dl.isPending ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />} Download
    </Button>
  );
}

export function ExportsPage() {
  const q = useExportsList();
  const rows = useMemo(() => q.data?.pages.flatMap((p) => p.data) ?? [], [q.data]);
  const pageInfo = q.data?.pages.at(-1)?.pageInfo;

  const columns = useMemo<ColumnDef<ExportDto, unknown>[]>(
    () => [
      { id: "kind", header: "Kind", enableHiding: false, cell: ({ row }) => <span className="font-medium">{row.original.kind.replace(/[_.]/g, " ")}</span> },
      {
        id: "status",
        header: "Status",
        cell: ({ row }) => {
          const expired = row.original.expiresAt !== null && new Date(row.original.expiresAt).getTime() < Date.now() && row.original.status === "succeeded";
          return (
            <div className="max-w-xs space-y-0.5">
              <StatusBadge status={expired ? "expired" : row.original.status} kind={expired ? "generic" : "job"} pulse={row.original.status === "running"} />
              {row.original.status === "failed" && row.original.error ? <p className="text-xs whitespace-normal text-destructive">{row.original.error}</p> : null}
            </div>
          );
        },
      },
      { id: "rowCount", header: "Rows", cell: ({ row }) => <span className="tabular-nums">{formatCount(row.original.rowCount)}</span> },
      { id: "createdAt", header: "Created", cell: ({ row }) => <span title={formatDateTime(row.original.createdAt)}>{formatRelative(row.original.createdAt)}</span> },
      { id: "expiresAt", header: "Expires", cell: ({ row }) => <span title={formatDateTime(row.original.expiresAt)}>{formatRelative(row.original.expiresAt, "—")}</span> },
      { id: "jobId", header: "Job", cell: ({ row }) => (row.original.jobId ? <Link href={`/jobs?job=${row.original.jobId}`} className="text-xs text-primary underline-offset-4 hover:underline" onClick={(e) => e.stopPropagation()}>View job</Link> : "—") },
      { id: "error", header: "Error", cell: ({ row }) => (row.original.error ? <span className="text-xs text-destructive">{row.original.error}</span> : "—") },
      { id: "download", header: "", enableHiding: false, size: 120, cell: ({ row }) => <DownloadButton e={row.original} /> },
    ],
    [],
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Exports"
        description="Files produced by export jobs (CSV reports, campaign batches). Files expire after 24 hours."
        actions={
          <Button variant="outline" size="sm" onClick={() => q.refetch()} disabled={q.isRefetching}>
            <RefreshCw className={q.isRefetching ? "size-4 animate-spin" : "size-4"} /> Refresh
          </Button>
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
        getRowId={(e) => e.id}
        initialColumnVisibility={{ error: false, sizeBytes: false }}
        emptyState={<EmptyState icon={Download} title="No exports yet" description="Export contacts, campaign reports or batch files and they will show up here with a download link." className="border-0" />}
      />
    </div>
  );
}
