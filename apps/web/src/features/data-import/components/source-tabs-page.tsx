"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { ExternalLink, Loader2, RefreshCw, Search, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import type { SheetImportDto, SheetTabDto } from "@/lib/api/dto";
import { errorMessage } from "@/lib/api/problem";
import { formatDateTime, formatRelative } from "@/lib/format/date";
import { BackLink } from "@/components/back-link";
import { DataTable } from "@/components/data-table";
import { PageHeader } from "@/components/page-header";
import { ProblemError } from "@/components/problem-error";
import { StatusBadge } from "@/components/status-badge";
import { formatCount } from "@/components/stat-tile";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { IMPORT_JOB_STATUS, importStatusLabel } from "@/features/imports/status";
import { usePatchSheetSource, useRefreshTabs, useRemoveSheetSource, useSheetHistory, useSheetSource, useSheetTabs } from "../hooks";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { useRouter } from "next/navigation";
import { QueueDialog } from "./queue-dialog";

const sheetUrl = (id: string) => `https://docs.google.com/spreadsheets/d/${id}`;

/** One sheet: its tabs with where each import got to, and the log of past imports. */
export function SourceTabsPage({ sourceId }: { sourceId: string }) {
  const source = useSheetSource(sourceId);
  const tabs = useSheetTabs(sourceId);
  const refresh = useRefreshTabs(sourceId);
  const patch = usePatchSheetSource(sourceId);
  const remove = useRemoveSheetSource();
  const router = useRouter();
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [queueItems, setQueueItems] = useState<{ sourceId: string; tab: string }[] | null>(null);
  const chosen = Object.keys(selected).filter((k) => selected[k]);
  const s = source.data;

  const columns = useMemo<ColumnDef<SheetTabDto, unknown>[]>(
    () => [
      { id: "tab", header: "Tab", enableHiding: false, cell: ({ row }) => <span className="font-medium">{row.original.tab}</span> },
      { id: "grid", header: "Rows (grid)", cell: ({ row }) => <span className="tabular-nums text-muted-foreground" title="The tab's size in Google, including empty rows">up to {formatCount(row.original.gridRows)}</span> },
      { id: "lastRow", header: "Imported up to row", cell: ({ row }) => (row.original.lastRow ? <span className="tabular-nums">{formatCount(row.original.lastRow)}</span> : <span className="text-muted-foreground">never imported</span>) },
      { id: "header", header: "Header row", cell: ({ row }) => <span className="tabular-nums">{row.original.headerRow ?? "—"}</span> },
      { id: "last", header: "Last import", cell: ({ row }) => (row.original.lastImportAt ? <span title={formatDateTime(row.original.lastImportAt)}>{formatRelative(row.original.lastImportAt)}</span> : "—") },
      {
        id: "action", header: "", cell: ({ row }) => {
          const t = row.original;
          if (t.activeImportId) {
            const waiting = t.activeImportStatus === "uploaded" || t.activeImportStatus === "mapped" || t.activeImportStatus === "checked";
            return (
              <Button variant={waiting ? "default" : "outline"} size="sm" asChild>
                <Link href={`/data-import/imports/${t.activeImportId}`}>{waiting ? "Waiting for you" : <><Loader2 className="size-4 animate-spin" aria-hidden /> {t.activeImportStatus === "running" ? "Importing…" : t.activeImportStatus === "checking" ? "Checking…" : "Reading…"}</>}</Link>
              </Button>
            );
          }
          return <Button variant="outline" size="sm" onClick={(e) => { e.stopPropagation(); setQueueItems([{ sourceId, tab: t.tab }]); }}><Search className="size-4" aria-hidden /> Read &amp; check</Button>;
        },
      },
    ],
    [sourceId],
  );

  if (source.isError) return <ProblemError error={source.error} />;
  return (
    <div className="space-y-6">
      <BackLink href="/data-import">All sheets</BackLink>
      <PageHeader
        title={s?.label ?? "Sheet"}
        description={s ? [s.title, s.hasSavedMapping ? "mapping saved" : "not mapped yet — the first import stops after reading so you can map it", s.notes].filter(Boolean).join(" · ") : undefined}
        meta={s?.hasSavedMapping ? <Badge variant="secondary">mapping saved</Badge> : null}
        actions={
          <>
            {s ? <Button variant="ghost" size="sm" asChild><a href={sheetUrl(s.spreadsheetId)} target="_blank" rel="noreferrer"><ExternalLink className="size-4" aria-hidden /> Open in Google</a></Button> : null}
            {s?.hasSavedMapping ? (
              <Button variant="ghost" size="sm" onClick={() => patch.mutateAsync({ clearSavedMapping: true }).then(() => toast.success("Saved mapping cleared; the next import asks for a new one")).catch((e: unknown) => toast.error(errorMessage(e)))} disabled={patch.isPending}>
                Forget mapping
              </Button>
            ) : null}
            <ConfirmDialog
              title="Remove this sheet from Data Import?"
              description="The sheet itself is untouched. A sheet with imports in its log cannot be removed."
              confirmLabel="Remove"
              destructive
              onConfirm={() => remove.mutateAsync(sourceId).then(() => { toast.success("Sheet removed"); router.push("/data-import"); }).catch((e: unknown) => toast.error(errorMessage(e)))}
              trigger={<Button variant="ghost" size="sm"><Trash2 className="size-4" aria-hidden /> Remove</Button>}
            />
            <Button variant="outline" size="sm" onClick={() => refresh.mutateAsync().catch((e: unknown) => toast.error(errorMessage(e)))} disabled={refresh.isPending}>
              {refresh.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <RefreshCw className="size-4" aria-hidden />} Refresh tabs
            </Button>
            <Button size="sm" onClick={() => setQueueItems(chosen.map((tab) => ({ sourceId, tab })))} disabled={!chosen.length}>
              <Upload className="size-4" aria-hidden /> Read &amp; check {chosen.length ? `${chosen.length} ${chosen.length === 1 ? "tab" : "tabs"}` : "selected"}
            </Button>
          </>
        }
      />
      {tabs.data?.clientEmail ? <p className="text-xs text-muted-foreground">If Google refuses a tab, share the sheet with <span className="font-mono">{tabs.data.clientEmail}</span> as Viewer.</p> : null}
      <DataTable
        columns={columns}
        data={tabs.data?.tabs ?? []}
        isLoading={tabs.isPending}
        error={tabs.error}
        onRetry={() => void tabs.refetch()}
        getRowId={(r) => r.tab}
        enableRowSelection
        rowSelection={selected}
        onRowSelectionChange={(u) => setSelected(typeof u === "function" ? u(selected) : u)}
        emptyTitle="No tabs"
        emptyDescription="Google reports no tabs in this sheet."
        toolbar={tabs.data?.cachedAt ? <span className="text-xs text-muted-foreground">Tab list as of {formatRelative(tabs.data.cachedAt)}</span> : null}
      />
      <History sourceId={sourceId} />
      <QueueDialog open={queueItems !== null} onOpenChange={(o) => { if (!o) setQueueItems(null); }} items={queueItems ?? []} sourceIds={[]} onQueued={(ids) => { setSelected({}); if (ids.length === 1) window.location.href = `/data-import/imports/${ids[0]}`; }} />
    </div>
  );
}

const outcomeLine = (i: SheetImportDto) => {
  const c = i.checkCounts ?? {};
  const parts = [
    i.status === "succeeded" && i.rowCountEstimate === 0 ? "nothing new" : null,
    i.inserted ? `${formatCount(i.inserted)} added` : null,
    c["existing"] ? `${formatCount(c["existing"])} already in CRM` : null,
    c["customer"] ? `${formatCount(c["customer"])} customers skipped` : null,
    c["suppressed"] ? `${formatCount(c["suppressed"])} unsubscribed skipped` : null,
    c["duplicate_in_sheet"] ? `${formatCount(c["duplicate_in_sheet"])} duplicates` : null,
  ].filter(Boolean);
  return parts.join(" · ");
};

/** "rows 2–10,000 imported on 26-09-2026", one line per import, newest first. */
function History({ sourceId }: { sourceId: string }) {
  const h = useSheetHistory(sourceId);
  const rows = h.data?.pages.flatMap((p) => p.data) ?? [];
  return (
    <Card>
      <CardHeader><CardTitle className="text-base">Import log</CardTitle></CardHeader>
      <CardContent className="space-y-2">
        {h.isPending ? <Skeleton className="h-16 w-full" /> : null}
        {h.isError ? <ProblemError error={h.error} compact /> : null}
        {h.data && !rows.length ? <p className="text-sm text-muted-foreground">No imports yet.</p> : null}
        {rows.map((i) => (
          <div key={i.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b pb-2 text-sm last:border-0">
            <Link href={`/data-import/imports/${i.id}`} className="font-medium hover:underline">{i.sheetTab}</Link>
            <span className="tabular-nums text-muted-foreground">{i.fromRow && i.toRow && i.toRow >= i.fromRow ? `rows ${formatCount(i.fromRow)}–${formatCount(i.toRow)}` : "no new rows"}</span>
            <span className="text-muted-foreground" title={formatDateTime(i.createdAt)}>{formatDateTime(i.createdAt)}</span>
            <StatusBadge status={IMPORT_JOB_STATUS[i.status]} kind="job" label={importStatusLabel(i.status)} />
            {outcomeLine(i) ? <span className="text-muted-foreground">{outcomeLine(i)}</span> : null}
            {i.error ? <span className="text-destructive">{i.error}</span> : null}
          </div>
        ))}
        {h.hasNextPage ? <Button variant="outline" size="sm" onClick={() => void h.fetchNextPage()} disabled={h.isFetchingNextPage}>Load more</Button> : null}
      </CardContent>
    </Card>
  );
}
