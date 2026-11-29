"use client";

import { useState } from "react";
import {
  flexRender,
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
  type OnChangeFn,
  type RowSelectionState,
  type VisibilityState,
} from "@tanstack/react-table";
import { Inbox, Loader2, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { EmptyState } from "@/components/empty-state";
import { ProblemError } from "@/components/problem-error";
import { formatCount } from "@/components/stat-tile";
import type { PageInfo } from "@/lib/api/dto";
import { cn } from "@/lib/utils";
import { ColumnToggle } from "./column-toggle";

export interface DataTableProps<TData> {
  columns: ColumnDef<TData, unknown>[];
  data: TData[];
  /** Keyset pagination from the API; when `hasMore`, a "Load more" button calls `onNext`. */
  pageInfo?: PageInfo;
  onNext?: () => void;
  isLoading?: boolean;
  isFetchingMore?: boolean;
  /** The query's error. Shown in place of the empty state, so a failed load never reads as "nothing here". */
  error?: unknown;
  onRetry?: () => void;
  getRowId?: (row: TData, index: number) => string;
  enableRowSelection?: boolean;
  rowSelection?: RowSelectionState;
  onRowSelectionChange?: OnChangeFn<RowSelectionState>;
  onRowClick?: (row: TData) => void;
  /** Left side of the toolbar: filters, search, bulk actions. */
  toolbar?: React.ReactNode;
  emptyState?: React.ReactNode;
  emptyTitle?: string;
  emptyDescription?: string;
  initialColumnVisibility?: VisibilityState;
  stickyHeader?: boolean;
  /** Visible height of the scroll container; defaults to the page flow. */
  maxHeight?: string;
  className?: string;
}

function selectionColumn<TData>(): ColumnDef<TData, unknown> {
  return {
    id: "__select",
    size: 36,
    enableHiding: false,
    header: ({ table }) => (
      <Checkbox
        aria-label="Select all rows"
        checked={table.getIsAllPageRowsSelected() || (table.getIsSomePageRowsSelected() && "indeterminate")}
        onCheckedChange={(v) => table.toggleAllPageRowsSelected(Boolean(v))}
      />
    ),
    cell: ({ row }) => (
      <Checkbox
        aria-label="Select row"
        checked={row.getIsSelected()}
        onCheckedChange={(v) => row.toggleSelected(Boolean(v))}
        onClick={(e) => e.stopPropagation()}
      />
    ),
  };
}

export function DataTable<TData>({
  columns,
  data,
  pageInfo,
  onNext,
  isLoading,
  isFetchingMore,
  error,
  onRetry,
  getRowId,
  enableRowSelection,
  rowSelection,
  onRowSelectionChange,
  onRowClick,
  toolbar,
  emptyState,
  emptyTitle = "Nothing here yet",
  emptyDescription,
  initialColumnVisibility,
  stickyHeader = true,
  maxHeight,
  className,
}: DataTableProps<TData>) {
  const [columnVisibility, setColumnVisibility] = useState<VisibilityState>(initialColumnVisibility ?? {});
  const [internalSelection, setInternalSelection] = useState<RowSelectionState>({});
  const allColumns = enableRowSelection ? [selectionColumn<TData>(), ...columns] : columns;

  const table = useReactTable({
    data,
    columns: allColumns,
    getCoreRowModel: getCoreRowModel(),
    getRowId,
    enableRowSelection: Boolean(enableRowSelection),
    state: { columnVisibility, rowSelection: rowSelection ?? internalSelection },
    onColumnVisibilityChange: setColumnVisibility,
    onRowSelectionChange: onRowSelectionChange ?? setInternalSelection,
    manualPagination: true,
  });

  const rows = table.getRowModel().rows;
  const visibleCount = table.getVisibleLeafColumns().length;
  const selectedCount = Object.keys(rowSelection ?? internalSelection).length;
  const showEmpty = !isLoading && rows.length === 0;
  const retry = onRetry ? (
    <Button variant="outline" size="sm" onClick={onRetry}>
      <RotateCcw className="size-4" aria-hidden /> Try again
    </Button>
  ) : null;

  return (
    <div className={cn("space-y-3", className)}>
      {(toolbar || columns.some((c) => c.enableHiding !== false)) && (
        <div className="flex flex-wrap items-center gap-2">
          {toolbar}
          {selectedCount > 0 ? <span className="text-sm text-muted-foreground">{selectedCount} selected</span> : null}
          <ColumnToggle table={table} />
        </div>
      )}
      {error && !showEmpty ? (
        <div className="flex flex-wrap items-center gap-2">
          <ProblemError error={error} title="Couldn't refresh this list" className="flex-1" />
          {retry}
        </div>
      ) : null}
      <div className="overflow-auto rounded-lg border" style={maxHeight ? { maxHeight } : undefined}>
        <Table>
          <TableHeader className={cn(stickyHeader && "sticky top-0 z-10 bg-background shadow-[inset_0_-1px_0_0_var(--border)]")}>
            {table.getHeaderGroups().map((hg) => (
              <TableRow key={hg.id} className="hover:bg-transparent">
                {hg.headers.map((h) => (
                  <TableHead key={h.id} style={{ width: h.getSize() !== 150 ? h.getSize() : undefined }} className="whitespace-nowrap">
                    {h.isPlaceholder ? null : flexRender(h.column.columnDef.header, h.getContext())}
                  </TableHead>
                ))}
              </TableRow>
            ))}
          </TableHeader>
          <TableBody>
            {isLoading
              ? Array.from({ length: 6 }).map((_, i) => (
                  <TableRow key={`s-${i}`}>
                    {Array.from({ length: visibleCount }).map((__, j) => (
                      <TableCell key={j}>
                        <Skeleton className="h-4 w-[70%]" />
                      </TableCell>
                    ))}
                  </TableRow>
                ))
              : rows.map((row) => (
                  <TableRow
                    key={row.id}
                    data-state={row.getIsSelected() ? "selected" : undefined}
                    onClick={onRowClick ? () => onRowClick(row.original) : undefined}
                    className={cn(onRowClick && "cursor-pointer")}
                  >
                    {row.getVisibleCells().map((cell) => (
                      <TableCell key={cell.id}>{flexRender(cell.column.columnDef.cell, cell.getContext())}</TableCell>
                    ))}
                  </TableRow>
                ))}
            {showEmpty ? (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={visibleCount} className={error ? "p-4 whitespace-normal" : "p-0"}>
                  {error ? (
                    <div className="space-y-3">
                      <ProblemError error={error} title="Couldn't load this list" />
                      {retry}
                    </div>
                  ) : (
                    emptyState ?? <EmptyState icon={Inbox} title={emptyTitle} description={emptyDescription} className="border-0" />
                  )}
                </TableCell>
              </TableRow>
            ) : null}
          </TableBody>
        </Table>
      </div>
      {!showEmpty && !isLoading ? (
        <div className="flex items-center justify-between text-sm text-muted-foreground">
          <span>
            Showing {formatCount(rows.length)}
            {pageInfo?.hasMore ? "+" : ""}
          </span>
          {pageInfo?.hasMore && onNext ? (
            <Button variant="outline" size="sm" onClick={onNext} disabled={isFetchingMore}>
              {isFetchingMore ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
              Load more
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
