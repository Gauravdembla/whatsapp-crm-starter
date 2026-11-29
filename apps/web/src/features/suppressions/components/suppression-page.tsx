"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { parseAsString, useQueryState } from "nuqs";
import type { ColumnDef } from "@tanstack/react-table";
import { Ban, ListPlus, Plus, Search, ShieldCheck, Undo2, X } from "lucide-react";
import { toast } from "sonner";
import type { SuppressionDto } from "@/lib/api/dto";
import { errorMessage } from "@/lib/api/problem";
import { formatDateTime, formatRelative } from "@/lib/format/date";
import { formatPhone } from "@/lib/format/phone";
import { useDebounced } from "@/hooks/use-debounced";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { DataTable } from "@/components/data-table";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useRemoveSuppression, useSuppressions } from "../hooks";
import { AddSuppressionDialog } from "./add-suppression-dialog";
import { BulkSuppressionDialog } from "./bulk-suppression-dialog";
import { CheckTool } from "./check-tool";

/** The API's source enum in the operator's words — the table printed raw `stop_reply`. */
export const SOURCE_LABEL: Record<string, string> = {
  manual: "Added by hand",
  stop_reply: "Replied STOP",
  import: "CSV import",
  api: "API",
  bulk: "Bulk add",
};

export function SuppressionPage() {
  const [q, setQ] = useQueryState("q", parseAsString.withDefault(""));
  const debounced = useDebounced(q, 300);
  const list = useSuppressions(debounced);
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.data) ?? [], [list.data]);
  const pageInfo = list.data?.pages.at(-1)?.pageInfo;
  const [addOpen, setAddOpen] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [checkOpen, setCheckOpen] = useState(false);
  const remove = useRemoveSuppression();

  const columns = useMemo<ColumnDef<SuppressionDto, unknown>[]>(
    () => [
      {
        id: "identity",
        header: "Phone / email",
        enableHiding: false,
        cell: ({ row }) => (
          <div className="min-w-0">
            {row.original.phone ? <p className="tabular-nums">{formatPhone(row.original.phone)}</p> : null}
            {row.original.email ? <p className="truncate text-sm text-muted-foreground">{row.original.email}</p> : null}
          </div>
        ),
      },
      {
        id: "contact",
        header: "Contact",
        cell: ({ row }) =>
          row.original.contact ? (
            <Link href={`/contacts/${row.original.contact.id}`} className="hover:underline" onClick={(e) => e.stopPropagation()}>
              {row.original.contact.name || row.original.contact.email || "Open"}
            </Link>
          ) : (
            <span className="text-muted-foreground">No matching contact</span>
          ),
      },
      { id: "reason", header: "Reason", cell: ({ row }) => row.original.reason ?? <span className="text-muted-foreground">—</span> },
      { id: "source", header: "Source", cell: ({ row }) => <Badge variant="secondary">{SOURCE_LABEL[row.original.source] ?? row.original.source.replace(/_/g, " ")}</Badge> },
      { id: "createdAt", header: "Added", cell: ({ row }) => <span title={formatDateTime(row.original.createdAt)}>{formatRelative(row.original.createdAt)}</span> },
      {
        id: "actions",
        header: "",
        enableHiding: false,
        size: 120,
        cell: ({ row }) => (
          <ConfirmDialog
            title="Restore this identity?"
            description="It is removed from the suppression list and any matching contact becomes reachable by campaigns again."
            confirmLabel="Restore"
            trigger={
              <Button size="sm" variant="ghost" onClick={(e) => e.stopPropagation()}>
                <Undo2 className="size-4" /> Restore
              </Button>
            }
            onConfirm={() => remove.mutateAsync(row.original.id).then(() => toast.success("Restored")).catch((e: unknown) => toast.error(errorMessage(e)))}
          />
        ),
      },
    ],
    [remove],
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Suppression list"
        description="Phones and emails that must never be messaged. Imports, exports and campaigns skip them; STOP replies land here automatically."
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => setCheckOpen(true)}>
              <ShieldCheck className="size-4" /> Check
            </Button>
            <Button variant="outline" size="sm" onClick={() => setBulkOpen(true)}>
              <ListPlus className="size-4" /> Bulk add
            </Button>
            <Button size="sm" onClick={() => setAddOpen(true)}>
              <Plus className="size-4" /> Add
            </Button>
          </>
        }
      />
      <DataTable
        error={list.error}
        onRetry={() => void list.refetch()}
        columns={columns}
        data={rows}
        isLoading={list.isPending}
        pageInfo={pageInfo}
        onNext={() => list.fetchNextPage()}
        isFetchingMore={list.isFetchingNextPage}
        getRowId={(r) => r.id}
        toolbar={
          <div className="relative w-full max-w-sm">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input value={q} onChange={(e) => void setQ(e.target.value)} placeholder="Search phone or email" className="pl-8" aria-label="Search suppressions" />
            {q ? (
              <button type="button" aria-label="Clear search" className="absolute top-1/2 right-2 -translate-y-1/2 text-muted-foreground hover:text-foreground" onClick={() => void setQ("")}>
                <X className="size-4" />
              </button>
            ) : null}
          </div>
        }
        emptyState={
          <EmptyState
            icon={Ban}
            title={debounced ? "No matches" : "Nothing suppressed"}
            description={debounced ? "Try a different phone or email." : "Add a number or email, or paste a list to suppress in bulk."}
            className="border-0"
          />
        }
      />
      <AddSuppressionDialog open={addOpen} onOpenChange={setAddOpen} />
      <BulkSuppressionDialog open={bulkOpen} onOpenChange={setBulkOpen} />
      <CheckTool open={checkOpen} onOpenChange={setCheckOpen} />
    </div>
  );
}
