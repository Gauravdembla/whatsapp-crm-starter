"use client";

import { useEffect, useRef } from "react";
import { flexRender, getCoreRowModel, useReactTable, type ColumnDef } from "@tanstack/react-table";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatCount } from "@/components/stat-tile";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import type { ContactRow } from "./contact-columns";

export interface SelectionState {
  /** `page`: explicit ids; `all`: everything matching the filter minus `excluded`. */
  mode: "page" | "all";
  ids: Set<string>;
  excluded: Set<string>;
}
export const emptySelection = (): SelectionState => ({ mode: "page", ids: new Set(), excluded: new Set() });
export const isSelected = (s: SelectionState, id: string) => (s.mode === "all" ? !s.excluded.has(id) : s.ids.has(id));

interface ContactsTableProps {
  columns: ColumnDef<ContactRow, unknown>[];
  rows: ContactRow[];
  isLoading: boolean;
  hasMore: boolean;
  isFetchingMore: boolean;
  onLoadMore: () => void;
  selection: SelectionState;
  onSelectionChange: (next: SelectionState) => void;
  onRowClick?: (row: ContactRow) => void;
  emptyState: React.ReactNode;
  /** Auto-fetch the next page when the scroll nears the bottom. */
  infinite?: boolean;
  className?: string;
}

const ROW_HEIGHT = 44;

/** Virtualised keyset table: 100-row pages append, only the visible rows render. */
export function ContactsTable({ columns, rows, isLoading, hasMore, isFetchingMore, onLoadMore, selection, onSelectionChange, onRowClick, emptyState, infinite = true, className }: ContactsTableProps) {
  const table = useReactTable({ data: rows, columns, getCoreRowModel: getCoreRowModel(), getRowId: (r) => r.id, manualPagination: true });
  const scrollRef = useRef<HTMLDivElement>(null);
  const tableRows = table.getRowModel().rows;
  const virtualizer = useVirtualizer({ count: tableRows.length, getScrollElement: () => scrollRef.current, estimateSize: () => ROW_HEIGHT, overscan: 12 });
  const items = virtualizer.getVirtualItems();
  const padTop = items[0]?.start ?? 0;
  const padBottom = items.length ? virtualizer.getTotalSize() - (items[items.length - 1]?.end ?? 0) : 0;

  const last = items[items.length - 1];
  useEffect(() => {
    if (!infinite || !hasMore || isFetchingMore || !last) return;
    if (last.index >= tableRows.length - 15) onLoadMore();
  }, [infinite, hasMore, isFetchingMore, last, tableRows.length, onLoadMore]);

  const allOnPage = rows.length > 0 && rows.every((r) => isSelected(selection, r.id));
  const someOnPage = rows.some((r) => isSelected(selection, r.id));
  const togglePage = (on: boolean) => {
    if (selection.mode === "all") {
      const excluded = new Set(selection.excluded);
      rows.forEach((r) => (on ? excluded.delete(r.id) : excluded.add(r.id)));
      onSelectionChange({ ...selection, excluded });
      return;
    }
    const ids = new Set(selection.ids);
    rows.forEach((r) => (on ? ids.add(r.id) : ids.delete(r.id)));
    onSelectionChange({ ...selection, ids });
  };
  const toggleRow = (id: string, on: boolean) => {
    if (selection.mode === "all") {
      const excluded = new Set(selection.excluded);
      if (on) excluded.delete(id);
      else excluded.add(id);
      onSelectionChange({ ...selection, excluded });
      return;
    }
    const ids = new Set(selection.ids);
    if (on) ids.add(id);
    else ids.delete(id);
    onSelectionChange({ ...selection, ids });
  };

  const colCount = columns.length + 1;
  const showEmpty = !isLoading && rows.length === 0;

  return (
    <div className={cn("space-y-2", className)}>
      <div ref={scrollRef} className="relative max-h-[calc(100vh-19rem)] min-h-64 overflow-auto rounded-lg border">
        <table className="w-full caption-bottom text-sm">
          <thead className="sticky top-0 z-10 bg-background shadow-[inset_0_-1px_0_0_var(--border)]">
            {table.getHeaderGroups().map((hg) => (
              <tr key={hg.id}>
                <th className="w-9 px-3 py-2 text-left">
                  <Checkbox aria-label="Select page" checked={allOnPage || (someOnPage && "indeterminate")} onCheckedChange={(v) => togglePage(Boolean(v))} />
                </th>
                {hg.headers.map((h) => (
                  <th key={h.id} style={{ width: h.getSize() !== 150 ? h.getSize() : undefined }} className="h-10 px-3 text-left align-middle text-xs font-medium whitespace-nowrap text-muted-foreground">
                    {h.isPlaceholder ? null : flexRender(h.column.columnDef.header, h.getContext())}
                  </th>
                ))}
              </tr>
            ))}
          </thead>
          <tbody>
            {isLoading
              ? Array.from({ length: 8 }).map((_, i) => (
                  <tr key={`s-${i}`} className="border-b" style={{ height: ROW_HEIGHT }}>
                    {Array.from({ length: colCount }).map((__, j) => (
                      <td key={j} className="px-3">
                        <Skeleton className="h-4 w-[70%]" />
                      </td>
                    ))}
                  </tr>
                ))
              : null}
            {padTop > 0 ? (
              <tr aria-hidden>
                <td colSpan={colCount} style={{ height: padTop, padding: 0 }} />
              </tr>
            ) : null}
            {items.map((vi) => {
              const row = tableRows[vi.index];
              if (!row) return null;
              const checked = isSelected(selection, row.id);
              return (
                <tr
                  key={row.id}
                  data-index={vi.index}
                  data-state={checked ? "selected" : undefined}
                  className={cn("border-b transition-colors hover:bg-muted/50 data-[state=selected]:bg-muted", onRowClick && "cursor-pointer")}
                  style={{ height: ROW_HEIGHT }}
                  onClick={onRowClick ? () => onRowClick(row.original) : undefined}
                >
                  <td className="px-3" onClick={(e) => e.stopPropagation()}>
                    <Checkbox aria-label="Select row" checked={checked} onCheckedChange={(v) => toggleRow(row.id, Boolean(v))} />
                  </td>
                  {row.getVisibleCells().map((cell) => (
                    <td key={cell.id} className="px-3 py-1.5 align-middle">
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </td>
                  ))}
                </tr>
              );
            })}
            {padBottom > 0 ? (
              <tr aria-hidden>
                <td colSpan={colCount} style={{ height: padBottom, padding: 0 }} />
              </tr>
            ) : null}
            {showEmpty ? (
              <tr>
                <td colSpan={colCount} className="p-0">
                  {emptyState}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      {!showEmpty && !isLoading ? (
        <div className="flex items-center justify-between text-sm text-muted-foreground">
          <span>
            Showing {formatCount(rows.length)}
            {hasMore ? "+" : ""}
          </span>
          {hasMore ? (
            <Button variant="outline" size="sm" onClick={onLoadMore} disabled={isFetchingMore}>
              {isFetchingMore ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
              Load more
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
