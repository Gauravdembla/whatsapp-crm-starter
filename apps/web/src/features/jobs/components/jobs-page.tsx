"use client";

import { useMemo } from "react";
import { parseAsString, parseAsStringLiteral, useQueryState } from "nuqs";
import type { ColumnDef } from "@tanstack/react-table";
import { JOB_STATUSES } from "@aoe/shared";
import { ListChecks, RefreshCw } from "lucide-react";
import type { JobDto, JobStatus } from "@/lib/api/dto";
import { formatDateTime, formatDuration, formatRelative } from "@/lib/format/date";
import { useJobsList } from "@/features/jobs/hooks";
import { firstLine, jobTypeLabel } from "@/features/jobs/labels";
import { PageHeader } from "@/components/page-header";
import { DataTable } from "@/components/data-table";
import { StatusBadge } from "@/components/status-badge";
import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatCount } from "@/components/stat-tile";
import { JobDrawer } from "./job-drawer";

const ALL = "all";
const statusParser = parseAsStringLiteral([ALL, ...JOB_STATUSES]).withDefault(ALL);

export function progressPct(j: Pick<JobDto, "status" | "processed" | "total">) {
  if (j.status === "succeeded") return 100;
  if (!j.total) return j.status === "running" ? null : 0;
  return Math.min(100, Math.round((j.processed / j.total) * 100));
}

export function JobsPage() {
  const [status, setStatus] = useQueryState("status", statusParser);
  const [jobId, setJobId] = useQueryState("job", parseAsString);
  const filters = useMemo(() => ({ status: status === ALL ? undefined : (status as JobStatus) }), [status]);
  const q = useJobsList(filters);
  const rows = useMemo(() => q.data?.pages.flatMap((p) => p.data) ?? [], [q.data]);
  const pageInfo = q.data?.pages.at(-1)?.pageInfo;

  const columns = useMemo<ColumnDef<JobDto, unknown>[]>(
    () => [
      { id: "type", header: "Job", accessorKey: "type", enableHiding: false, cell: ({ row }) => <span className="font-medium">{jobTypeLabel(row.original.type)}</span> },
      {
        id: "status",
        header: "Status",
        accessorKey: "status",
        cell: ({ row }) => {
          const reason = row.original.status === "failed" ? firstLine(row.original.error) : null;
          return (
            <div className="max-w-xs space-y-0.5">
              <StatusBadge status={row.original.status} kind="job" />
              {reason ? <p className="truncate text-xs text-destructive" title={row.original.error ?? undefined}>{reason}</p> : null}
            </div>
          );
        },
      },
      {
        id: "progress",
        header: "Progress",
        size: 220,
        cell: ({ row }) => {
          const pct = progressPct(row.original);
          return (
            <div className="flex items-center gap-2">
              <Progress value={pct ?? 0} className="h-1.5 w-28" aria-label="Progress" />
              <span className="text-xs tabular-nums text-muted-foreground">
                {pct === null ? "…" : `${pct}%`}
                {row.original.total ? ` · ${formatCount(row.original.processed)}/${formatCount(row.original.total)}` : ""}
              </span>
            </div>
          );
        },
      },
      { id: "failed", header: "Failed", accessorKey: "failed", cell: ({ row }) => (row.original.failed ? <span className="text-destructive tabular-nums">{formatCount(row.original.failed)}</span> : <span className="text-muted-foreground">0</span>) },
      { id: "createdAt", header: "Created", accessorKey: "createdAt", cell: ({ row }) => <span title={formatDateTime(row.original.createdAt)}>{formatRelative(row.original.createdAt)}</span> },
      { id: "duration", header: "Duration", cell: ({ row }) => (row.original.startedAt ? formatDuration(row.original.startedAt, row.original.finishedAt ?? undefined) : "—") },
      { id: "id", header: "Reference", accessorKey: "id", cell: ({ row }) => <span className="font-mono text-xs text-muted-foreground">{row.original.id.slice(0, 8)}</span> },
    ],
    [],
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Jobs"
        description="Background work: imports, bulk edits, exports and campaign runs."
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
        getRowId={(r) => r.id}
        onRowClick={(r) => setJobId(r.id)}
        initialColumnVisibility={{ id: false }}
        toolbar={
          <Select value={status} onValueChange={(v) => setStatus(v as typeof status)}>
            <SelectTrigger className="w-40" size="sm" aria-label="Filter by status">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All statuses</SelectItem>
              {JOB_STATUSES.map((s) => (
                <SelectItem key={s} value={s} className="capitalize">
                  {s}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
        emptyState={
          <EmptyState
            icon={ListChecks}
            title={status === ALL ? "No jobs yet" : `No ${status} jobs`}
            description="Imports, bulk operations and exports are tracked here with live progress."
            className="border-0"
          />
        }
      />
      <JobDrawer jobId={jobId} onClose={() => setJobId(null)} />
    </div>
  );
}
