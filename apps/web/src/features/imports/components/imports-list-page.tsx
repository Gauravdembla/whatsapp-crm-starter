"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Plus, Upload } from "lucide-react";
import type { ImportDto } from "@/lib/api/dto";
import { formatDateTime, formatRelative } from "@/lib/format/date";
import { DataTable } from "@/components/data-table";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { formatCount } from "@/components/stat-tile";
import { Button } from "@/components/ui/button";
import { formatBytes } from "@/components/import-wizard/dropzone";
import { useImportsList } from "../hooks";
import { IMPORT_JOB_STATUS, importStatusLabel } from "../status";
import { ImportWizard } from "./import-wizard";


export function ImportsListPage() {
  const router = useRouter();
  const q = useImportsList();
  const rows = useMemo(() => q.data?.pages.flatMap((p) => p.data) ?? [], [q.data]);
  const [wizardOpen, setWizardOpen] = useState(() => rows.length === 0);
  const pageInfo = q.data?.pages.at(-1)?.pageInfo;

  const columns = useMemo<ColumnDef<ImportDto, unknown>[]>(
    () => [
      {
        id: "file",
        header: "File",
        enableHiding: false,
        cell: ({ row }) => (
          <div className="min-w-0">
            <Link href={`/contacts/import/${row.original.id}`} className="block truncate font-medium hover:underline" onClick={(e) => e.stopPropagation()}>
              {row.original.originalFilename ?? row.original.id.slice(0, 8)}
            </Link>
            <p className="text-xs text-muted-foreground">
              {row.original.sizeBytes ? formatBytes(row.original.sizeBytes) : ""}
              {row.original.rowCountEstimate ? ` · ≈ ${formatCount(row.original.rowCountEstimate)} rows` : ""}
            </p>
          </div>
        ),
      },
      { id: "status", header: "Status", cell: ({ row }) => <StatusBadge status={IMPORT_JOB_STATUS[row.original.status]} kind="job" label={importStatusLabel(row.original.status)} /> },
      { id: "inserted", header: "Inserted", cell: ({ row }) => <span className="tabular-nums">{formatCount(row.original.inserted)}</span> },
      { id: "updated", header: "Updated", cell: ({ row }) => <span className="tabular-nums">{formatCount(row.original.updated)}</span> },
      { id: "skipped", header: "Skipped", cell: ({ row }) => <span className="tabular-nums">{formatCount(row.original.skipped)}</span> },
      { id: "errored", header: "Errors", cell: ({ row }) => <span className={row.original.errored ? "text-destructive tabular-nums" : "tabular-nums text-muted-foreground"}>{formatCount(row.original.errored)}</span> },
      { id: "createdAt", header: "Started", cell: ({ row }) => <span title={formatDateTime(row.original.createdAt)}>{formatRelative(row.original.createdAt)}</span> },
      { id: "finishedAt", header: "Finished", cell: ({ row }) => formatDateTime(row.original.finishedAt) },
    ],
    [],
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Imports"
        description="Upload CSVs of contacts. Each import validates a sample, then runs as a job with per-row error reporting."
        actions={
          <Button size="sm" onClick={() => setWizardOpen((o) => !o)} variant={wizardOpen ? "outline" : "default"}>
            <Plus className="size-4" /> {wizardOpen ? "Hide wizard" : "New import"}
          </Button>
        }
      />
      {wizardOpen || (!q.isPending && rows.length === 0) ? <ImportWizard /> : null}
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
        onRowClick={(r) => router.push(`/contacts/import/${r.id}`)}
        initialColumnVisibility={{ finishedAt: false }}
        emptyState={<EmptyState icon={Upload} title="No imports yet" description="Your import history will appear here." className="border-0" />}
      />
    </div>
  );
}
