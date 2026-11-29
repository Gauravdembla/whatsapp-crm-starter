"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { ListOrdered, Plus, Search, Sheet } from "lucide-react";
import { toast } from "sonner";
import type { SheetSourceDto } from "@/lib/api/dto";
import { formatRelative } from "@/lib/format/date";
import { useDebounced } from "@/hooks/use-debounced";
import { DataTable } from "@/components/data-table";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { ProblemError } from "@/components/problem-error";
import { formatCount } from "@/components/stat-tile";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAddSheetSource, useSheetSources } from "../hooks";
import { QueueDialog } from "./queue-dialog";

/** Every Google Sheet leads come from, with where its imports stand. */
export function SourcesListPage() {
  const router = useRouter();
  const [q, setQ] = useState("");
  const search = useDebounced(q.trim(), 300);
  const list = useSheetSources(search);
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.data) ?? [], [list.data]);
  const pageInfo = list.data?.pages.at(-1)?.pageInfo;
  const [adding, setAdding] = useState(false);
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [queueOpen, setQueueOpen] = useState(false);
  const chosen = Object.keys(selected).filter((k) => selected[k]);

  const columns = useMemo<ColumnDef<SheetSourceDto, unknown>[]>(
    () => [
      {
        id: "label", header: "Sheet", enableHiding: false,
        cell: ({ row }) => (
          <div className="min-w-0">
            <Link href={`/data-import/${row.original.id}`} className="font-medium hover:underline" onClick={(e) => e.stopPropagation()}>{row.original.label}</Link>
            {row.original.title && row.original.title !== row.original.label ? <p className="truncate text-xs text-muted-foreground">{row.original.title}</p> : null}
          </div>
        ),
      },
      { id: "tabs", header: "Tabs", cell: ({ row }) => <span className="tabular-nums">{row.original.tabCount === null ? "—" : formatCount(row.original.tabCount)}</span> },
      { id: "mapping", header: "Mapping", cell: ({ row }) => (row.original.hasSavedMapping ? <Badge variant="secondary">saved</Badge> : <span className="text-xs text-muted-foreground">not yet</span>) },
      { id: "last", header: "Last import", cell: ({ row }) => (row.original.lastImportAt ? formatRelative(row.original.lastImportAt) : <span className="text-muted-foreground">never</span>) },
    ],
    [],
  );

  return (
    <div className="space-y-4">
      <PageHeader
        title="Data Import"
        description="Leads from your Google Sheets. Add a sheet once, map its columns once, then import each tab's new rows whenever you like — one tab at a time."
        actions={
          <>
            <Button variant="outline" size="sm" asChild><Link href="/data-import/queue"><ListOrdered className="size-4" aria-hidden /> Queue</Link></Button>
            <Button variant="outline" size="sm" onClick={() => setQueueOpen(true)} disabled={!chosen.length}>Read &amp; check {chosen.length ? `${chosen.length} ${chosen.length === 1 ? "sheet" : "sheets"}` : "selected"}</Button>
            <Button size="sm" onClick={() => setAdding(true)}><Plus className="size-4" aria-hidden /> Add Google Sheet</Button>
          </>
        }
      />
      <DataTable
        columns={columns}
        data={rows}
        isLoading={list.isPending}
        isFetchingMore={list.isFetchingNextPage}
        error={list.error}
        onRetry={() => void list.refetch()}
        pageInfo={pageInfo}
        onNext={() => void list.fetchNextPage()}
        getRowId={(r) => r.id}
        enableRowSelection
        rowSelection={selected}
        onRowSelectionChange={(u) => setSelected(typeof u === "function" ? u(selected) : u)}
        onRowClick={(r) => router.push(`/data-import/${r.id}`)}
        toolbar={
          <div className="relative w-72">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search sheets…" aria-label="Search sheets" className="pl-9" />
          </div>
        }
        emptyState={<EmptyState icon={Sheet} title="No sheets yet" description="Add a Google Sheet by its link. It must be shared with the CRM's Google account." action={<Button onClick={() => setAdding(true)}><Plus className="size-4" aria-hidden /> Add Google Sheet</Button>} />}
      />
      <AddSourceDialog open={adding} onOpenChange={setAdding} onAdded={(id) => router.push(`/data-import/${id}`)} />
      <QueueDialog open={queueOpen} onOpenChange={setQueueOpen} sourceIds={chosen} items={[]} onQueued={() => setSelected({})} />
    </div>
  );
}

function AddSourceDialog({ open, onOpenChange, onAdded }: { open: boolean; onOpenChange: (o: boolean) => void; onAdded: (id: string) => void }) {
  const add = useAddSheetSource();
  const [url, setUrl] = useState("");
  const [label, setLabel] = useState("");
  const submit = async () => {
    try {
      const s = await add.mutateAsync({ url: url.trim(), label: label.trim() });
      toast.success(`Added "${s.label}" with ${formatCount(s.tabCount ?? 0)} tabs`);
      setUrl(""); setLabel("");
      onOpenChange(false);
      onAdded(s.id);
    } catch {
      /* ProblemError below */
    }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!add.isPending) { onOpenChange(o); add.reset(); } }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Add a Google Sheet</DialogTitle>
          <DialogDescription>Paste the link from the browser. The sheet must be shared with the Google account the CRM uses (Viewer is enough); if it is not, the error tells you the address.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="src-url">Sheet link</Label>
            <Input id="src-url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://docs.google.com/spreadsheets/d/…" autoFocus />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="src-label">Name in the CRM</Label>
            <Input id="src-label" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. LYF March leads" />
          </div>
          {add.isError ? <ProblemError error={add.error} compact /> : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={add.isPending}>Cancel</Button>
          <Button onClick={submit} disabled={add.isPending || !url.trim() || !label.trim()}>{add.isPending ? "Checking the sheet…" : "Add sheet"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

