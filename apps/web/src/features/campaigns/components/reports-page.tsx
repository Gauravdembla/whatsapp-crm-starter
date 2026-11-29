"use client";

import { useMemo } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { parseAsStringLiteral, useQueryState } from "nuqs";
import type { ColumnDef } from "@tanstack/react-table";
import { BarChart3 } from "lucide-react";
import { useCampaignsList } from "@/features/campaigns/hooks";
import type { CampaignDto } from "@/features/campaigns/types";
import { PageHeader } from "@/components/page-header";
import { DataTable } from "@/components/data-table";
import { StatusBadge } from "@/components/status-badge";
import { EmptyState } from "@/components/empty-state";
import { formatCount } from "@/components/stat-tile";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatDateTime } from "@/lib/format/date";
import { pct } from "./stats-tiles";

const REPORT_STATUSES = ["completed", "paused", "cancelled"] as const;
const REPORT_STATUS_LABEL: Record<(typeof REPORT_STATUSES)[number], string> = { completed: "Finished", paused: "Paused", cancelled: "Stopped" };
const statusParser = parseAsStringLiteral(REPORT_STATUSES).withDefault("completed");

/**
 * Campaigns that have finished (or were stopped), with headline delivery numbers and a link to the full
 * report. Filtered by the API, so a page of drafts or running campaigns can never hide the finished ones.
 */
export function ReportsPage() {
  const router = useRouter();
  const [status, setStatus] = useQueryState("status", statusParser);
  const q = useCampaignsList({ status, limit: 50 }, { poll: false });
  const rows = useMemo(() => q.data?.pages.flatMap((p) => p.data) ?? [], [q.data]);
  const pageInfo = q.data?.pages.at(-1)?.pageInfo;

  const columns = useMemo<ColumnDef<CampaignDto, unknown>[]>(
    () => [
      { id: "name", header: "Campaign", enableHiding: false, cell: ({ row }) => <Link href={`/campaigns/${row.original.id}/report`} className="font-medium hover:underline" onClick={(e) => e.stopPropagation()}>{row.original.name}</Link> },
      { id: "status", header: "Status", cell: ({ row }) => <StatusBadge status={row.original.status} kind="campaign" /> },
      { id: "connection", header: "Connection", cell: ({ row }) => row.original.connectionName ?? "—" },
      { id: "total", header: "Recipients", cell: ({ row }) => <span className="tabular-nums">{formatCount(row.original.stats.total)}</span> },
      { id: "delivered", header: "Delivered", cell: ({ row }) => <span className="tabular-nums">{formatCount(row.original.stats.delivered + row.original.stats.read)} <span className="text-xs text-muted-foreground">({pct(row.original.stats.delivered + row.original.stats.read, row.original.stats.total)})</span></span> },
      { id: "read", header: "Read", cell: ({ row }) => <span className="tabular-nums">{formatCount(row.original.stats.read)} <span className="text-xs text-muted-foreground">({pct(row.original.stats.read, row.original.stats.total)})</span></span> },
      { id: "failed", header: "Failed", cell: ({ row }) => <span className={row.original.stats.failed ? "tabular-nums text-destructive" : "tabular-nums text-muted-foreground"}>{formatCount(row.original.stats.failed)} <span className="text-xs text-muted-foreground">({pct(row.original.stats.failed, row.original.stats.total)})</span></span> },
      { id: "completedAt", header: "Finished", cell: ({ row }) => formatDateTime(row.original.completedAt ?? row.original.cancelledAt) },
    ],
    [],
  );

  return (
    <div className="space-y-6">
      <PageHeader title="Reports" description="Delivery outcomes for finished campaigns. Open a row for error breakdowns, CSV downloads and resends." />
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
        onRowClick={(r) => router.push(`/campaigns/${r.id}/report`)}
        toolbar={
          <Select value={status} onValueChange={(v) => void setStatus(v as typeof status)}>
            <SelectTrigger className="w-40" size="sm" aria-label="Which campaigns">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {REPORT_STATUSES.map((s) => (
                <SelectItem key={s} value={s}>
                  {REPORT_STATUS_LABEL[s]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
        emptyState={<EmptyState icon={BarChart3} title={`No ${REPORT_STATUS_LABEL[status].toLowerCase()} campaigns`} description="Reports appear here once a campaign completes, is paused or is stopped." className="border-0" />}
      />
    </div>
  );
}
